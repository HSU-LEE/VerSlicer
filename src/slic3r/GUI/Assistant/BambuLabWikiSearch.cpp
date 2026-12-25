#include "BambuLabWikiSearch.hpp"

#include <boost/log/trivial.hpp>
#include "AssistantConfig.hpp"
#include "BambuLabWikiSearchCore.hpp"

#include "slic3r/GUI/GUI_App.hpp"

#include "slic3r/Utils/Http.hpp"

#include <nlohmann/json.hpp>

#include <chrono>
#include <mutex>
#include <unordered_map>
#include <unordered_set>

#include <boost/algorithm/string.hpp>

namespace Slic3r { namespace GUI {

namespace {

constexpr const char* kWikiHost = "https://wiki.bambulab.com";

using namespace BambuLabWikiSearchCore;

struct WikiCacheEntry
{
    nlohmann::json                        context;
    std::chrono::steady_clock::time_point at;
    /** The wiki did not answer: keep this only briefly, so that the same question can
     *  be asked again soon without repeating the failed requests at once. */
    bool                                  failed{false};
};

std::mutex& wiki_cache_mutex()
{
    static std::mutex m;
    return m;
}

std::unordered_map<std::string, WikiCacheEntry>& wiki_cache()
{
    static std::unordered_map<std::string, WikiCacheEntry> c;
    return c;
}

std::string cache_key(const std::string& query, const std::string& locale, size_t max_pages)
{
    return locale + "|" + query + "|" + std::to_string(max_pages);
}

std::string http_post_json_sync(const std::string& url, const std::string& body)
{
    std::string response;
    std::string error;
    Http::post(url)
        .tls_verify(true)
        .header("Content-Type", "application/json")
        .header("Accept", "application/json")
        .timeout_connect(5)
        .timeout_max(20)
        .set_post_body(body)
        .on_error([&](std::string body_in, std::string err, unsigned) {
            response = std::move(body_in);
            error    = std::move(err);
        })
        .on_complete([&](std::string body_in, unsigned) { response = std::move(body_in); })
        .perform_sync();
    if (!error.empty() && response.empty())
        return {};
    (void) error;
    return response;
}

std::string http_get_sync(const std::string& url)
{
    std::string response;
    std::string error;
    Http::get(url)
        .tls_verify(true)
        .header("Accept", "text/html,application/xhtml+xml")
        .timeout_connect(5)
        .timeout_max(25)
        .on_error([&](std::string body_in, std::string err, unsigned) {
            response = std::move(body_in);
            error    = std::move(err);
        })
        .on_complete([&](std::string body_in, unsigned) { response = std::move(body_in); })
        .perform_sync();
    if (!error.empty() && response.empty())
        return {};
    (void) error;
    return response;
}

bool query_has_hangul(const std::string& query)
{
    const auto* bytes = reinterpret_cast<const unsigned char*>(query.data());
    for (size_t i = 0; i + 2 < query.size(); ++i) {
        if (bytes[i] == 0xEA && bytes[i + 1] >= 0xB0 && bytes[i + 1] <= 0xBF)
            return true;
        if (bytes[i] == 0xEB || bytes[i] == 0xEC)
            return true;
        if (bytes[i] == 0xED && bytes[i + 1] <= 0x9E)
            return true;
    }
    return false;
}

int& wiki_search_depth()
{
    static thread_local int depth = 0;
    return depth;
}

} // namespace

std::string BambuLabWikiSearch::wiki_locale(bool ko_ui) { return BambuLabWikiSearchCore::wiki_locale(ko_ui); }

std::string BambuLabWikiSearch::normalize_search_query(const std::string& user_request, bool ko_ui)
{
    return BambuLabWikiSearchCore::normalize_search_query(user_request, ko_ui);
}

std::string BambuLabWikiSearch::html_to_plain_text(const std::string& html, size_t max_chars)
{
    return BambuLabWikiSearchCore::html_to_plain_text(html, max_chars);
}

bool BambuLabWikiSearch::allowed()
{
    AppConfig* cfg = wxGetApp().app_config;
    return assistant_wiki_search_enabled() && cfg && !cfg->get_stealth_mode();
}

std::vector<BambuWikiPageHit> BambuLabWikiSearch::search_pages(const std::string& query, const std::string& locale,
                                                               size_t limit, bool* answered)
{
    std::vector<BambuWikiPageHit> hits;
    if (answered)
        *answered = false;
    if (query.empty() || !allowed())
        return hits;

    struct DepthGuard {
        DepthGuard() { ++wiki_search_depth(); }
        ~DepthGuard() { --wiki_search_depth(); }
    } depth_guard;
    (void) depth_guard;

    const bool upgrade = wiki_search_depth() == 1 && locale == "en" && query_has_hangul(query);
    const std::string use_locale = upgrade ? std::string("ko") : locale;

    const std::string response = http_post_json_sync(std::string(kWikiHost) + "/graphql", search_request_body(query, use_locale));

    std::vector<SearchHit> found;
    const bool             ok = parse_search_response(response, found);
    if (answered)
        *answered = ok;
    if (!ok) {
        BOOST_LOG_TRIVIAL(warning) << "[BambuWiki] search failed, " << response.size() << " bytes received";
        return hits;
    }
    for (const SearchHit& f : found) {
        if (hits.size() >= limit)
            break;
        hits.push_back({f.id, f.title, f.path, f.description, std::string(kWikiHost) + "/" + use_locale + "/" + f.path});
    }

    if (hits.empty() && use_locale != "en")
        return search_pages(query, "en", limit, answered);
    return hits;
}

std::string BambuLabWikiSearch::fetch_page_excerpt(const std::string& path, const std::string& locale,
                                                   size_t max_chars)
{
    if (path.empty() || !allowed())
        return {};
    const std::string url  = std::string(kWikiHost) + "/" + locale + "/" + path;
    const std::string html = http_get_sync(url);
    if (html.empty())
        return {};
    return html_to_plain_text(html, max_chars);
}

nlohmann::json BambuLabWikiSearch::build_wiki_context(const std::string& user_request, bool ko_ui, size_t max_pages,
                                                      size_t max_chars_per_page)
{
    const std::string locale = wiki_locale(ko_ui);
    const std::string query  = normalize_search_query(user_request, ko_ui);
    if (query.empty())
        return nlohmann::json::array();
    if (!allowed())
        return nlohmann::json::array({{{"note", "Wiki search is turned off in VerSlicer's settings. Answer without it."}}});

    {
        std::lock_guard<std::mutex> lock(wiki_cache_mutex());
        const auto                  key = cache_key(query, locale, max_pages);
        const auto                    it  = wiki_cache().find(key);
        if (it != wiki_cache().end()) {
            const auto age = std::chrono::steady_clock::now() - it->second.at;
            if (age < (it->second.failed ? std::chrono::seconds(60) : std::chrono::seconds(30 * 60)))
                return it->second.context;
        }
    }

    nlohmann::json articles = nlohmann::json::array();
    bool           answered = false;
    const auto     hits     = search_pages(query, locale, std::max(max_pages, size_t(3)), &answered);

    size_t added = 0;
    for (const BambuWikiPageHit& hit : hits) {
        if (added >= max_pages)
            break;
        std::string excerpt = fetch_page_excerpt(hit.path, locale, max_chars_per_page);
        if (excerpt.size() < 80 && locale != "en")
            excerpt = fetch_page_excerpt(hit.path, "en", max_chars_per_page);
        if (excerpt.size() < 40)
            continue;
        nlohmann::json item;
        item["title"]   = hit.title;
        item["url"]     = hit.url;
        item["path"]    = hit.path;
        item["excerpt"] = excerpt;
        articles.push_back(std::move(item));
        ++added;
    }

    {
        std::lock_guard<std::mutex> lock(wiki_cache_mutex());
        wiki_cache()[cache_key(query, locale, max_pages)] = {
            articles, std::chrono::steady_clock::now(), !answered || (articles.empty() && !hits.empty())};
    }
    return articles;
}

nlohmann::json BambuLabWikiSearch::build_wiki_context_from_queries(const std::vector<std::string>& queries, bool ko_ui,
                                                                   size_t max_pages, size_t max_chars_per_page)
{
    nlohmann::json merged   = nlohmann::json::array();
    std::unordered_set<std::string> seen_paths;

    for (const std::string& q : queries) {
        if (merged.size() >= max_pages)
            break;
        const std::string trimmed = boost::trim_copy(q);
        if (trimmed.empty())
            continue;
        const nlohmann::json batch = build_wiki_context(trimmed, ko_ui, max_pages, max_chars_per_page);
        if (!batch.is_array())
            continue;
        for (const auto& item : batch) {
            if (!item.is_object())
                continue;
            const std::string path = item.value("path", "");
            const std::string dedupe_key = path.empty() ? item.value("url", "") : path;
            if (!dedupe_key.empty() && !seen_paths.insert(dedupe_key).second)
                continue;
            merged.push_back(item);
            if (merged.size() >= max_pages)
                break;
        }
    }

    return merged;
}

}} // namespace
