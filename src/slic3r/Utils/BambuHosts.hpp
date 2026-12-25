#ifndef slic3r_Utils_BambuHosts_hpp_
#define slic3r_Utils_BambuHosts_hpp_

#include <algorithm>
#include <cctype>
#include <string>

namespace Slic3r {

/** Does this URL go to Bambu Lab over https? The X-BBL-* headers (device ID, OS,
 *  client version) are sent only there. The parsed host has to equal a listed
 *  domain or be a subdomain of it. Pure. */
inline bool is_bambu_url(std::string url)
{
    std::transform(url.begin(), url.end(), url.begin(), [](unsigned char c) { return char(std::tolower(c)); });
    static const std::string scheme = "https://";
    if (url.compare(0, scheme.size(), scheme) != 0)
        return false;
    // No Bambu URL carries a login or a backslash; both can hide the real host.
    std::string host = url.substr(scheme.size(), url.find_first_of("/?#", scheme.size()) - scheme.size());
    if (host.find_first_of("@\\") != std::string::npos)
        return false;
    host = host.substr(0, host.find(':'));

    for (const char* name : {"bambulab.com", "bambulab.cn", "bambu-lab.com", "bblmw.com", "makerworld.com", "makerworld.com.cn"}) {
        const std::string domain = name;
        if (host == domain)
            return true;
        if (host.size() > domain.size() && host[host.size() - domain.size() - 1] == '.' &&
            host.compare(host.size() - domain.size(), domain.size(), domain) == 0)
            return true;
    }
    return false;
}

} // namespace Slic3r

#endif
