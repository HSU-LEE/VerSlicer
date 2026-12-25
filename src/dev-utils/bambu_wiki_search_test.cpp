#include "../slic3r/GUI/Assistant/BambuLabWikiSearchCore.hpp"
#include "../slic3r/GUI/Assistant/AssistantActionCritic.hpp"
#include "../slic3r/GUI/Assistant/AssistantRequestRouter.hpp"

#include <nlohmann/json.hpp>

#include <cstdlib>
#include <iostream>
#include <string>
#include <vector>

using namespace Slic3r::GUI;

static int g_failures = 0;

static void expect_true(bool cond, const char* label)
{
    if (!cond) {
        std::cerr << "FAIL: " << label << '\n';
        ++g_failures;
    }
}

int main()
{
    {
        const std::string html = R"(<html><head><title>T</title><script>x</script></head><body><p>Retraction length</p><p>Reduce nozzle temperature.</p></body></html>)";
        const std::string text = BambuLabWikiSearchCore::html_to_plain_text(html, 500);
        expect_true(text.find("Retraction") != std::string::npos, "html strip retraction");
        expect_true(text.find("<p>") == std::string::npos, "html tags removed");
    }

    {
        expect_true(BambuLabWikiSearchCore::normalize_search_query("lots of stringing", true).find("stringing") != std::string::npos,
                    "query kept as written");
        expect_true(BambuLabWikiSearchCore::normalize_search_query("  bed adhesion  ", true) == "bed adhesion",
                    "query trimmed");
    }

    {
        expect_true(!AssistantRequestRouter::benefits_from_wiki("fix it"), "wiki is a tool, not a prefetch");
        expect_true(!AssistantRequestRouter::benefits_from_wiki("rotate 90"), "wiki is a tool, not a prefetch");
    }

    {
        nlohmann::json root = {{"message", "ok"}, {"actions", nlohmann::json::array()}};
        const nlohmann::json wiki = nlohmann::json::array({
            {{"title", "Stringing"}, {"excerpt", "Increase retraction length and lower nozzle temperature."}},
        });
        const AssistantCriticResult critic = AssistantActionCritic::review(root, "lots of stringing", wiki);
        expect_true(critic.verdict == AssistantCriticVerdict::Approve, "empty actions are not a keyword revise");
        expect_true(critic.suggested_keys.empty(), "critic does not invent keys");
    }

    {
        // Quotes, backslashes, line breaks and broken UTF-8 in the user's words must not break the request.
        const std::string query = "layer\nshift \"x\" \\ \t 층";
        const nlohmann::json body = nlohmann::json::parse(BambuLabWikiSearchCore::search_request_body(query, "ko"));
        expect_true(body["variables"]["query"] == query && body["variables"]["locale"] == "ko", "query travels as a variable");
        expect_true(body["query"].get<std::string>().find("shift") == std::string::npos, "query text is not part of the GraphQL");
        expect_true(nlohmann::json::accept(BambuLabWikiSearchCore::search_request_body("half \xEC\x9A", "ko")), "broken UTF-8 does not throw");
    }

    {
        std::vector<BambuLabWikiSearchCore::SearchHit> hits;
        expect_true(BambuLabWikiSearchCore::parse_search_response(
                        R"({"data":{"pages":{"search":{"results":[{"id":"a","title":"T","path":"p/q","description":null},{"id":"b"}]}}}})", hits)
                        && hits.size() == 1 && hits[0].path == "p/q",
                    "search hits, null fields allowed");
        hits.clear();
        expect_true(BambuLabWikiSearchCore::parse_search_response(R"({"data":{"pages":{"search":{"results":[]}}}})", hits) && hits.empty(),
                    "no hits is an answer");
        for (const char* failed : {"", "<html>", R"({"errors":[{"message":"Syntax Error"}]})", R"({"data":null})", "[1]"})
            expect_true(!BambuLabWikiSearchCore::parse_search_response(failed, hits), "a failed request is not an empty answer");
    }

    {
        // Cut inside a word without spaces: the excerpt must stay valid UTF-8.
        std::string korean = "a";
        for (int i = 0; i < 100; ++i)
            korean += "\xEC\xB8\xB5";
        for (size_t max = 90; max < 96; ++max)
            expect_true(nlohmann::json::accept(nlohmann::json(BambuLabWikiSearchCore::html_to_plain_text(korean, max))
                                                   .dump(-1, ' ', false, nlohmann::json::error_handler_t::ignore))
                            && BambuLabWikiSearchCore::html_to_plain_text(korean, max).find("\xEF\xBF\xBD") == std::string::npos
                            && (BambuLabWikiSearchCore::html_to_plain_text(korean, max).size() - 1 - 3) % 3 == 0,
                        "Korean excerpt is cut between characters");
    }

    if (getenv("OLLAMA_WIKI_E2E") && std::string(getenv("OLLAMA_WIKI_E2E")) == "1") {
        std::cout << "OLLAMA_WIKI_E2E=1 skipped in offline test (run from app with network)\n";
    }

    if (g_failures == 0) {
        std::cout << "bambu_wiki_search_test: all passed\n";
        return EXIT_SUCCESS;
    }
    std::cerr << "bambu_wiki_search_test: " << g_failures << " failure(s)\n";
    return EXIT_FAILURE;
}
