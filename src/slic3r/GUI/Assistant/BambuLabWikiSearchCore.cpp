#include "BambuLabWikiSearchCore.hpp"

#include "AssistantJsonUtil.hpp"

#include <boost/algorithm/string.hpp>
#include <nlohmann/json.hpp>

#include <regex>

namespace Slic3r { namespace GUI {
namespace BambuLabWikiSearchCore {

std::string wiki_locale(bool ko_ui) { return ko_ui ? "ko" : "en"; }

std::string normalize_search_query(const std::string& user_request, bool ko_ui)
{
    (void) ko_ui;
    std::string q = user_request;
    boost::trim(q);
    return q;
}

std::string html_to_plain_text(const std::string& html, size_t max_chars)
{
    std::string text = html;
    text             = std::regex_replace(text, std::regex(R"(<script[\s\S]*?</script>)", std::regex::icase), " ");
    text             = std::regex_replace(text, std::regex(R"(<style[\s\S]*?</style>)", std::regex::icase), " ");
    text             = std::regex_replace(text, std::regex(R"(<nav[\s\S]*?</nav>)", std::regex::icase), " ");
    text             = std::regex_replace(text, std::regex(R"(<header[\s\S]*?</header>)", std::regex::icase), " ");
    text             = std::regex_replace(text, std::regex(R"(<footer[\s\S]*?</footer>)", std::regex::icase), " ");
    text             = std::regex_replace(text, std::regex(R"(<[^>]+>)"), "\n");
    text             = std::regex_replace(text, std::regex(R"(\s+)"), " ");
    boost::trim(text);

    if (max_chars > 0 && text.size() > max_chars) {
        text = assistant_utf8_prefix(text, max_chars);
        const auto cut = text.rfind(' ');
        if (cut != std::string::npos && cut > max_chars / 2)
            text = text.substr(0, cut);
        text += "…";
    }
    return text;
}

std::string search_request_body(const std::string& query, const std::string& locale)
{
    const nlohmann::json body = {
        {"query", "query($query: String!, $locale: String) { pages { search(query: $query, locale: $locale) "
                  "{ results { id title path description } } } }"},
        {"variables", {{"query", query}, {"locale", locale}}},
    };
    return body.dump(-1, ' ', false, nlohmann::json::error_handler_t::replace);
}

bool parse_search_response(const std::string& body, std::vector<SearchHit>& hits)
{
    const nlohmann::json            root = nlohmann::json::parse(body, nullptr, false);
    static const nlohmann::json::json_pointer where("/data/pages/search/results");
    if (!root.is_object() || !root.contains(where) || !root.at(where).is_array())
        return false;
    for (const auto& r : root.at(where)) {
        SearchHit hit{AssistantJson::str(r, "id"), AssistantJson::str(r, "title"), AssistantJson::str(r, "path"),
                      AssistantJson::str(r, "description")};
        if (!hit.path.empty())
            hits.push_back(std::move(hit));
    }
    return true;
}

} // namespace BambuLabWikiSearchCore
}} // namespace
