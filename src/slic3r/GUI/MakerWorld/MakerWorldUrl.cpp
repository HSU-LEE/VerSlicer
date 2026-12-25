#include "MakerWorldUrl.hpp"
#include "MakerWorldSearchCore.hpp"

#ifndef ASSISTANT_HEADLESS_TEST
#include "../GUI_App.hpp"
#endif

#include <boost/algorithm/string.hpp>
#include <boost/regex.hpp>

#include <cctype>
#include <cstdlib>
#include <initializer_list>

namespace Slic3r { namespace GUI {

namespace {

bool host_in(const std::string& host, std::initializer_list<const char*> domains)
{
    for (const char* domain : domains)
        if (host == domain || boost::algorithm::ends_with(host, std::string(".") + domain))
            return true;
    return false;
}

std::string url_path(const std::string& url)
{
    const size_t host = url.find("://");
    const size_t path = host == std::string::npos ? std::string::npos : url.find_first_of("/?#", host + 3);
    if (path == std::string::npos || url[path] != '/')
        return {};
    return url.substr(path, url.find_first_of("?#", path) - path);
}

} // namespace

std::string url_host(const std::string& url)
{
    std::string lower = url;
    boost::algorithm::to_lower(lower);
    size_t start = 0;
    if (boost::algorithm::starts_with(lower, "https://"))
        start = 8;
    else if (boost::algorithm::starts_with(lower, "http://"))
        start = 7;
    else
        return {};
    const std::string authority = lower.substr(start, lower.find_first_of("/?#", start) - start);
    if (authority.find('@') != std::string::npos)
        return {};
    const std::string host = authority.substr(0, authority.find(':'));
    for (const char c : host)
        if (!((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-' || c == '.'))
            return {};
    return host;
}

bool is_makerworld_host_url(const std::string& url)
{
    // MakerHub is MakerWorld's name on Bambu's own test servers (makerhub-*.bambu-lab.com).
    return host_in(url_host(url), {"makerworld.com", "makerworld.com.cn", "bambu-lab.com"});
}

bool is_bambu_token_url(const std::string& url)
{
    return boost::algorithm::istarts_with(url, "https://")
        && host_in(url_host(url), {"makerworld.com", "makerworld.com.cn", "bambulab.com", "bambulab.cn"});
}

bool is_direct_model_url(const std::string& url)
{
    if (!boost::algorithm::istarts_with(url, "https://") || url_host(url).empty())
        return false;
    const std::string path = boost::algorithm::to_lower_copy(url_path(url));
    return boost::algorithm::ends_with(path, ".3mf")
        || (is_makerworld_host_url(url) && path.find("/download") != std::string::npos);
}

std::string model_file_name_from_url(const std::string& url)
{
    const std::string path = url_path(url);
    std::string       name;
    for (size_t i = path.rfind('/') + 1; i < path.size(); ++i) {
        if (path[i] == '%' && i + 2 < path.size() && std::isxdigit(static_cast<unsigned char>(path[i + 1]))
            && std::isxdigit(static_cast<unsigned char>(path[i + 2]))) {
            name.push_back(static_cast<char>(std::strtol(path.substr(i + 1, 2).c_str(), nullptr, 16)));
            i += 2;
        } else {
            name.push_back(path[i]);
        }
    }
    if (!boost::algorithm::iends_with(name, ".3mf"))
        return "model.3mf";
    return model_file_name(name, "model");
}

std::string parse_design_id_from_url(const std::string& url)
{
    if (url.empty())
        return {};
    static const boost::regex id_re(R"(/models?/(\d+)(?:[-/?#]|$))", boost::regex_constants::icase);
    boost::smatch m;
    if (boost::regex_search(url, m, id_re) && m.size() > 1)
        return m[1].str();
    return {};
}

std::string parse_profile_id_from_url(const std::string& url)
{
    if (url.empty())
        return {};
    static const boost::regex profile_re(R"(#profileId-(\d+))", boost::regex_constants::icase);
    boost::smatch m;
    if (boost::regex_search(url, m, profile_re) && m.size() > 1)
        return m[1].str();
    return {};
}

std::string absolute_makerworld_browser_url(const std::string& url_or_path)
{
    if (url_or_path.empty())
        return {};
    if (url_or_path.find("https://") == 0 || url_or_path.find("http://") == 0)
        return url_or_path;

#ifdef ASSISTANT_HEADLESS_TEST
    const std::string host = "https://makerworld.com/";
#else
    const std::string host = wxGetApp().get_model_http_url(
        wxGetApp().app_config ? wxGetApp().app_config->get_country_code() : "US");
#endif
    if (!url_or_path.empty() && url_or_path.front() == '/')
        return host.substr(0, host.size() - 1) + url_or_path;
    return host + url_or_path;
}

std::string first_link(const std::string& text)
{
    static const boost::regex link_re(R"(https?://[!-~]+)", boost::regex_constants::icase);
    boost::smatch m;
    if (!boost::regex_search(text, m, link_re))
        return {};
    std::string link = m[0].str();
    boost::algorithm::trim_right_if(link, boost::is_any_of(".,;:!?)]}>'\""));
    return link;
}

bool text_contains_makerworld_link(const std::string& text)
{
    return is_makerworld_host_url(first_link(text));
}

}} // namespace
