#include "../slic3r/GUI/MakerWorld/MakerWorldSearchCore.hpp"
#include "../slic3r/GUI/MakerWorld/MakerWorldUrl.hpp"

#include <cstdlib>
#include <iostream>
#include <string>

using namespace Slic3r::GUI;

static int g_failures = 0;

static void expect_true(bool cond, const char* label)
{
    if (!cond) {
        std::cerr << "FAIL: " << label << '\n';
        ++g_failures;
    }
}

static void expect_eq(const std::string& got, const std::string& want, const char* label)
{
    if (got != want) {
        std::cerr << "FAIL: " << label << " got='" << got << "' want='" << want << "'\n";
        ++g_failures;
    }
}

int main()
{
    expect_eq(parse_design_id_from_url("https://makerworld.com/en/models/12345"), "12345",
              "parse_design_id_numeric");
    expect_eq(parse_design_id_from_url("https://makerworld.com/en/models/12345-articulated-dragon"), "12345",
              "parse_design_id_slug");
    expect_eq(parse_profile_id_from_url("https://makerworld.com/en/models/99#profileId-42"), "42",
              "parse_profile_id_from_url");
    expect_eq(absolute_makerworld_browser_url("api/sign-in/ticket?to=%2Fko%2Fmodels%2F1"),
              "https://makerworld.com/api/sign-in/ticket?to=%2Fko%2Fmodels%2F1", "absolute_browser_url");
    expect_true(is_makerworld_host_url("https://makerworld.com/en/models/1"), "is_makerworld_host_url");
    expect_true(!is_makerworld_host_url("https://example.com/models/1"), "not_makerworld_host");

    const std::string json = R"({
        "hits": [
            {"design": {"designId": "42", "designTitle": "Keycap", "login_required": true}},
            {"id": "7", "title": "Dragon"},
            {"id": "7", "title": "Dragon Duplicate"}
        ]
    })";
    const auto hits = parse_hits_json(json);
    expect_true(hits.size() == 3, "parse_hits_json count");
    expect_eq(hits[0].design_id, "42", "parse_hits designId");
    expect_eq(hits[0].title, "Keycap", "parse_hits designTitle");
    expect_true(hits[0].login_required, "parse_hits login_required");

    std::vector<MakerWorldCandidate> pool;
    MakerWorldCandidate a;
    a.design_id = "1";
    a.title     = "Articulated Dragon";
    a.download_count = 5000;
    pool.push_back(a);
    MakerWorldCandidate b;
    b.design_id = "2";
    b.title     = "Phone Stand";
    pool.push_back(b);
    MakerWorldCandidate c;
    c.design_id = "3";
    c.title     = "Dragon Mini";
    c.download_count = 12000;
    pool.push_back(c);

    const auto filtered = filter_by_query(pool, "dragon");
    expect_true(filtered.size() >= 1, "filter_by_query");
    expect_true(filtered[0].title.find("Dragon") != std::string::npos || filtered[0].title.find("dragon") != std::string::npos,
                "filter_by_query top has dragon");

    const auto ranked = rank_and_dedupe(hits, "dragon", 2, true);
    expect_true(ranked.size() == 2, "rank_and_dedupe limit");
    expect_eq(ranked[0].design_id, "7", "rank_and_dedupe dragon first");

    std::vector<MakerWorldCandidate> dup = hits;
    dup.push_back(hits[1]);
    const auto deduped = rank_and_dedupe(std::move(dup), "dragon", 8, true);
    expect_true(deduped.size() == 2, "rank_and_dedupe dedupe");

    const auto merged = merge_candidates(pool, filtered);
    expect_true(merged.size() >= 2, "merge_candidates");

    const auto variants = search_query_variants("keyboard cap", "keycap");
    expect_true(variants.size() >= 2, "search_query_variants with translation");
    bool has_keycap = false;
    for (const auto& v : variants) {
        if (v == "keycap")
            has_keycap = true;
    }
    expect_true(has_keycap, "search_query_variants translated english");

    const auto preserved = search_query_variants("articulated dragon mini");
    expect_true(preserved.size() == 1 && preserved.front() == "articulated dragon mini",
                "search_query_variants preserves model-selected qualifiers");

    const std::string sanitized = sanitize_search_text("dragon\u200B\u200C");
    expect_eq(sanitized, "dragon", "sanitize_search_text zero_width");

    std::vector<MakerWorldCandidate> or_pool;
    MakerWorldCandidate x;
    x.design_id = "10";
    x.title     = "Articulated Cat";
    or_pool.push_back(x);
    MakerWorldCandidate y;
    y.design_id = "11";
    y.title     = "Phone Holder";
    or_pool.push_back(y);
    const auto or_result = filter_by_query_scored(or_pool, "cat phone", 8);
    expect_true(or_result.size() >= 1, "filter_by_query_scored or_fallback");

    // The query comes from ChatGPT; normalization only picks a quoted phrase,
    // lowercases and cleans characters. No word lists rewrite it.
    expect_eq(normalize_makerworld_search_query("Articulated Dragon"), "articulated dragon", "normalize lowercases");
    expect_eq(normalize_makerworld_search_query("find me a \"keycap cat\""), "keycap cat",
              "normalize quoted phrase");
    expect_eq(normalize_makerworld_search_query("  phone   stand  "), "phone stand", "normalize collapses spaces");

    std::vector<MakerWorldCandidate> word_pool;
    MakerWorldCandidate dragonfly;
    dragonfly.design_id = "20";
    dragonfly.title     = "Dragonfly Ornament";
    word_pool.push_back(dragonfly);
    MakerWorldCandidate dragon;
    dragon.design_id = "21";
    dragon.title     = "Articulated Dragon";
    dragon.download_count = 8000;
    word_pool.push_back(dragon);
    const auto word_ranked = rank_and_dedupe(word_pool, "dragon", 2, true);
    expect_true(!word_ranked.empty() && word_ranked[0].design_id == "21",
                "word_boundary ranks exact dragon first");

    // Hosts are compared as hosts, never as text somewhere in the URL.
    expect_eq(url_host("https://MakerWorld.com:443/en/models/1"), "makerworld.com", "url_host lower case, no port");
    expect_eq(url_host("https://makerworld.com?x"), "makerworld.com", "url_host ends at ?");
    for (const char* bad : {"", "makerworld.com", "ftp://makerworld.com/x", "https://user@evil.net/x", "https://makerworld.com@evil.net/x",
                            "https://makerworld.com:443@evil.net/x", "https://makerworld.com\\@evil.net/x", "https:///makerworld.com/x",
                            "https://maker world.com/x", "https://\xEC\x9A\xA9.com/x"})
        expect_eq(url_host(bad), "", bad);

    for (const char* ok : {"https://makerworld.com/api/v1/x", "https://api.bambulab.com/v1/x", "https://api.bambulab.cn/v1/x",
                           "https://www.makerworld.com.cn/x", "HTTPS://API.BAMBULAB.COM/x"})
        expect_true(is_bambu_token_url(ok), ok);
    for (const char* no : {"https://files.example.net/x.3mf?ref=makerworld.com", "https://makerworld.com.evil.net/x", "https://evilmakerworld.com/x",
                           "https://makerworld.com@evil.net/x", "http://makerworld.com/x", "https://evil.net/makerworld.com/x.3mf",
                           "https://makerworld.bblmw.com/x.3mf", "https://bucket.s3.amazonaws.com/bambulab.com/x.3mf"})
        expect_true(!is_bambu_token_url(no), no);

    expect_true(!is_makerworld_host_url("https://example.com/?u=https://makerworld.com/models/1"), "MakerWorld only in the query");
    expect_true(is_makerworld_host_url("https://makerhub-qa.bambu-lab.com/x"), "MakerHub test server");
    expect_true(is_direct_model_url("https://files.example.net/a/x.3MF?sig=1"), "https .3mf on any host");
    expect_true(!is_direct_model_url("http://files.example.net/x.3mf"), "plain http is refused");
    expect_true(!is_direct_model_url("https://files.example.net/x.exe?name=y.3mf"), ".3mf only in the query");
    expect_true(!is_direct_model_url("https://files.example.net/download/setup"), "download path on a foreign host");
    expect_true(is_direct_model_url("https://makerworld.com/api/design/1/download"), "MakerWorld download address");

    expect_eq(model_file_name_from_url("https://a.net/b/my%20part.3mf?sig=a/b"), "my part.3mf", "name without the query");
    expect_eq(model_file_name_from_url("https://a.net/%2e%2e%2f%2e%2e%2fx.3mf"), "_.._x.3mf", "name cannot leave the folder");
    expect_eq(model_file_name_from_url("https://a.net/download?id=1"), "model.3mf", "no name");
    expect_eq(model_file_name_from_url("https://a.net"), "model.3mf", "no path");

    expect_eq(first_link("이거 https://makerworld.com/ko/models/123를 가져와"), "https://makerworld.com/ko/models/123", "link before a Korean particle");
    expect_eq(parse_design_id_from_url(first_link("(https://makerworld.com/ko/models/123).")), "123", "link in brackets");
    expect_true(text_contains_makerworld_link("see https://makerworld.com/en/models/1"), "text with a link");
    expect_true(!text_contains_makerworld_link("see https://example.com/makerworld.com"), "text with a foreign link");

    expect_eq(model_file_name("a/b:c", ""), "a_b_c.3mf", "file name without separators");
    expect_eq(model_file_name("../../x.3MF", ""), "_.._x.3mf", "file name without parent folders");
    expect_eq(model_file_name("..", "f"), "model.3mf", "dots only");
    expect_eq(model_file_name("", "model_7"), "model_7.3mf", "fallback name");
    std::string korean;
    for (int i = 0; i < 40; ++i)
        korean += "\xEC\x9A\xA9"; // 용
    for (int lead = 0; lead < 3; ++lead) {
        const std::string name = model_file_name(std::string(lead, 'a') + korean, "");
        const std::string stem = name.substr(lead, name.size() - 4 - lead);
        expect_true(name.size() <= 84 && stem.size() % 3 == 0 && stem == korean.substr(0, stem.size()), "long Korean title is cut between characters");
    }

    // Tags and descriptions help ranking but are not part of the author.
    const auto tagged = parse_hits_json(R"({"hits":[{"id":9,"title":"\u9f99","titleTranslated":"Baby Dragon","designCreator":{"name":"Bob"},
                                             "tags":["toy","flexi"],"description":"<p>moves</p>"}]})");
    expect_true(tagged.size() == 1, "tagged hit");
    expect_eq(tagged[0].author, "Bob", "author is only the author");
    expect_true(tagged[0].search_text.find("flexi") != std::string::npos, "tags are kept for ranking");
    expect_true(filter_by_query_scored(tagged, "flexi dragon", 8).size() == 1, "tags and the translated title match");
    expect_true(parse_hits_json(R"({"total":0,"hits":null})").empty(), "no hits");

    expect_eq(search_query_variants("\xEC\x9A\xA9", "dragon").front(), "dragon", "the translation is searched first");
    const auto both = rank_and_dedupe(word_pool, std::vector<std::string>{"dragon", "\xEC\x9A\xA9"}, 1, true);
    expect_true(both.size() == 1 && both[0].design_id == "21", "ranked by the wording that fits best");

    expect_true(classify_search_failure({200, 0}) == SearchFailure::NoMatches, "one search ran: no matches");
    expect_true(classify_search_failure({0, 0, 0}) == SearchFailure::Unreachable, "offline");
    expect_true(classify_search_failure({503, 0}) == SearchFailure::ServerTrouble, "server trouble");
    expect_true(classify_search_failure({401, 401}) == SearchFailure::SignInExpired, "sign-in expired");
    expect_true(classify_search_failure({401, 200}) == SearchFailure::NoMatches, "worked without the expired sign-in");
    expect_true(classify_search_failure({}) == SearchFailure::NoMatches, "nothing asked");

    if (g_failures == 0) {
        std::cout << "makerworld_search_test: all passed\n";
        return EXIT_SUCCESS;
    }
    std::cerr << "makerworld_search_test: " << g_failures << " failure(s)\n";
    return EXIT_FAILURE;
}
