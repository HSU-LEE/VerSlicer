#ifndef slic3r_BambuLabWikiSearchCore_hpp_
#define slic3r_BambuLabWikiSearchCore_hpp_

#include <string>
#include <vector>

namespace Slic3r { namespace GUI {

/** Text helpers for Bambu Lab wiki search (no network). */
namespace BambuLabWikiSearchCore {

std::string wiki_locale(bool ko_ui);
std::string normalize_search_query(const std::string& user_request, bool ko_ui);
std::string html_to_plain_text(const std::string& html, size_t max_chars = 0);

/** Body of the search request. The user's text travels as a GraphQL variable, so quotes
 *  and line breaks in it cannot break the query. */
std::string search_request_body(const std::string& query, const std::string& locale);

struct SearchHit
{
    std::string id;
    std::string title;
    std::string path;
    std::string description;
};
/** Read the answer to a search. False when it is not a search result (error page, GraphQL error). */
bool parse_search_response(const std::string& body, std::vector<SearchHit>& hits);

} // namespace BambuLabWikiSearchCore

}} // namespace

#endif
