// Headless tests for the ChatGPT account's text handling: event stream, errors,
// model list and signing keys. No network.

#include "../slic3r/GUI/Assistant/ChatGptAccountCore.hpp"

#include <nlohmann/json.hpp>

#include <cstdlib>
#include <iostream>
#include <string>

using namespace Slic3r::GUI::ChatGptAccountCore;

static int g_failures = 0;

static void expect_true(bool cond, const std::string& label)
{
    if (!cond) {
        std::cerr << "FAIL: " << label << '\n';
        ++g_failures;
    }
}

static void expect_eq(const std::string& got, const std::string& want, const std::string& label)
{
    if (got != want) {
        std::cerr << "FAIL: " << label << " got='" << got << "' want='" << want << "'\n";
        ++g_failures;
    }
}

static ResponsesStream read_all(const std::string& body)
{
    ResponsesStream s;
    s.feed(body);
    s.finish();
    return s;
}

static void test_stream_chunks()
{
    // Unescaped Korean, CRLF line ends, a comment line, and no line break at the end.
    const std::string body =
        "event: response.created\r\n"
        "data: {\"type\":\"response.created\"}\r\n\r\n"
        ": keep-alive\r\n\r\n"
        "data: {\"type\":\"response.output_text.delta\",\"delta\":\"채움을 \"}\r\n\r\n"
        "data: {\"type\":\"response.output_text.delta\",\"delta\":\"30%로 바꿨어요 🎉\"}\r\n\r\n"
        "data: {\"type\":\"response.output_item.done\",\"item\":{\"type\":\"function_call\",\"name\":\"set_config\",\"arguments\":\"{\\\"a\\\":1}\"}}\r\n\r\n"
        "data: [DONE]\r\n\r\n"
        "data: {\"type\":\"response.completed\",\"response\":{\"output\":[]}}";
    const std::string want = "채움을 30%로 바꿨어요 🎉";

    // Every size of piece cuts lines and UTF-8 characters at every possible place.
    for (size_t size = 1; size <= body.size(); ++size) {
        std::string     deltas;
        ResponsesStream s([&deltas](const std::string& d) { deltas += d; });
        for (size_t at = 0; at < body.size(); at += size)
            s.feed(body.substr(at, size));
        s.finish();
        const std::string label = "pieces of " + std::to_string(size) + " bytes: ";
        expect_eq(s.text, want, label + "text");
        expect_eq(deltas, want, label + "deltas");
        expect_true(s.completed && s.error.empty(), label + "completed");
        expect_true(s.calls.size() == 1 && s.calls[0].first == "set_config" && s.calls[0].second == "{\"a\":1}", label + "tool call");
    }
}

static void test_stream_results()
{
    // The final output repeats the calls: they must not run twice.
    const std::string call = R"({"type":"function_call","name":"slice","arguments":"{}"})";
    ResponsesStream   s    = read_all("data: {\"type\":\"response.output_item.done\",\"item\":" + call + "}\n\n"
                                    "data: {\"type\":\"response.completed\",\"response\":{\"output\":[" + call
                                    + R"(,{"type":"message","content":[{"type":"output_text","text":"Done"}]}]}})" + "\n\n");
    expect_true(s.calls.size() == 1, "final output replaces the calls seen before");
    expect_eq(s.text, "Done", "text of the final output");

    // Wrong field types are skipped, not thrown.
    s = read_all("data: {\"type\":5}\ndata: {\"type\":\"response.output_text.delta\",\"delta\":null}\n"
                 "data: {\"type\":\"response.output_item.done\",\"item\":[1]}\ndata: {\"type\":\"response.completed\",\"response\":null}\n"
                 "data: 7\ndata: {broken\n");
    expect_true(s.completed && s.text.empty() && s.calls.empty(), "odd events are skipped");

    // Limit reached: keep the text, drop the calls (their arguments may be cut).
    s = read_all("data: {\"type\":\"response.output_text.delta\",\"delta\":\"Half an answer\"}\n"
                 "data: {\"type\":\"response.output_item.done\",\"item\":" + call + "}\n"
                 "data: {\"type\":\"response.incomplete\",\"response\":{\"error\":null,\"incomplete_details\":{\"reason\":\"max_output_tokens\"}}}\n");
    expect_true(s.completed && s.error.empty() && s.calls.empty(), "incomplete: no error, no calls");
    expect_eq(s.text, "Half an answer", "incomplete keeps the text");
    s = read_all(R"(data: {"type":"response.incomplete","response":{"error":null,"incomplete_details":{"reason":"content_filter"}}})");
    expect_eq(s.error, "ChatGPT stopped before the reply finished (content_filter).", "incomplete without text");
}

static void test_errors()
{
    expect_eq(read_all(R"(data: {"type":"error","code":"rate_limit_exceeded","message":"Rate limit reached"})").error,
              "ChatGPT HTTP 429: Rate limit reached", "stream rate limit");
    expect_eq(read_all(R"(data: {"type":"response.failed","response":{"error":{"code":"server_error","message":"Oops"}}})").error,
              "ChatGPT HTTP 500: Oops", "stream server error");
    expect_eq(read_all(R"(data: {"type":"error","error":{"message":"Bad tool schema"}})").error, "Bad tool schema", "nested message");
    expect_eq(read_all(R"(data: {"type":"response.failed","response":{"error":null}})").error,
              "ChatGPT stopped before the reply finished.", "failure without a reason is not 'null'");

    expect_eq(json_error_message(R"({"error":{"message":"m","code":"c"}})"), "m", "error message");
    expect_eq(json_error_message(R"({"error":{"message":null,"code":"c"}})"), "c", "error code");
    expect_eq(json_error_message(R"({"error":"invalid_grant"})"), "invalid_grant", "error string");
    expect_eq(json_error_message("<html>502</html>"), "", "not JSON");
    expect_eq(json_error_message(""), "", "empty body");
    expect_eq(http_error(401, R"({"error":{"message":"token expired"}})"), "ChatGPT HTTP 401: token expired", "status kept with a message");
    expect_eq(http_error(503, ""), "ChatGPT HTTP 503", "status kept without a body");
}

static void test_models_and_keys()
{
    const auto models = parse_models(R"({"models":[{"slug":"a","visibility":"list"},{"slug":"h","visibility":"hide"},{"id":"b"},{"id":7},3]})");
    expect_true(models == std::vector<std::string>({"a", "b"}), "visible models only");
    expect_true(parse_models(R"({"data":[{"id":"x"}]})") == std::vector<std::string>({"x"}), "OpenAI list form");
    bool threw = false;
    try {
        parse_models("<html>");
    } catch (const std::exception&) {
        threw = true;
    }
    expect_true(threw, "a page that is no model list is an error");

    expect_eq(pick_model("", models), "a", "unset: first model");
    expect_eq(pick_model("qwen2.5:7b", models), "a", "old local tag: first model");
    expect_eq(pick_model("b", models), "b", "listed model");
    expect_eq(pick_model("other", models), "other", "unlisted ChatGPT model is kept");
    expect_eq(pick_model("other", {}), "other", "no list: keep the saved model");

    std::string       n, e;
    const std::string jwks = R"({"keys":[{"kid":"1","kty":"EC"},{"kid":"2","kty":"RSA","n":"N","e":"E"}]})";
    expect_true(find_signing_key(jwks, "2", n, e) == KeyLookup::Found && n == "N" && e == "E", "key found");
    expect_true(find_signing_key(jwks, "1", n, e) == KeyLookup::Missing, "not an RSA key");
    expect_true(find_signing_key(jwks, "3", n, e) == KeyLookup::Missing, "rotated key: fetch again");
    expect_true(find_signing_key("<html>Sign in to Wi-Fi</html>", "2", n, e) == KeyLookup::Unreadable, "captive portal page");
    expect_true(find_signing_key("", "2", n, e) == KeyLookup::Unreadable, "nothing downloaded");
}

int main()
{
    test_stream_chunks();
    test_stream_results();
    test_errors();
    test_models_and_keys();
    if (g_failures == 0) {
        std::cout << "chatgpt_account_test: all passed\n";
        return EXIT_SUCCESS;
    }
    std::cerr << "chatgpt_account_test: " << g_failures << " failure(s)\n";
    return EXIT_FAILURE;
}
