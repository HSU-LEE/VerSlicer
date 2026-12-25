#ifndef slic3r_MakerWorldUrl_hpp_
#define slic3r_MakerWorldUrl_hpp_

#include <string>

namespace Slic3r { namespace GUI {

/** Lower-case host of an http(s) URL without port. Empty for anything that is not a
 *  plain web address, including URLs that hide the real host behind a login ("user@host"). */
std::string url_host(const std::string& url);

/** True if URL host is MakerWorld / MakerHub (any path). */
bool is_makerworld_host_url(const std::string& url);

/** True if the Bambu Cloud token may be sent to this URL: https, and a Bambu Lab host. */
bool is_bambu_token_url(const std::string& url);

/** True if URL can be imported as a model file: https on any host, and a .3mf file or a
 *  MakerWorld download address. Only is_bambu_token_url() hosts get the user's token. */
bool is_direct_model_url(const std::string& url);

/** File name of a direct model link, without its query; "model.3mf" when it has none. */
std::string model_file_name_from_url(const std::string& url);

/** Extract numeric design id from a MakerWorld model page URL, or empty. */
std::string parse_design_id_from_url(const std::string& url);

/** Extract profile id from #profileId-{id} URL fragment, or empty. */
std::string parse_profile_id_from_url(const std::string& url);

/** The first web link in a chat message, without the punctuation or the Korean
 *  particle that may follow it ("https://…/models/123를"). Empty when there is none. */
std::string first_link(const std::string& text);

/** True when text looks like a MakerWorld model page or direct download link. */
bool text_contains_makerworld_link(const std::string& text);

/** Ensure browser-openable absolute MakerWorld URL (plugin may return api/... paths). */
std::string absolute_makerworld_browser_url(const std::string& url_or_path);

}} // namespace

#endif
