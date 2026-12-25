#ifndef slic3r_ChatGptAccountCore_hpp_
#define slic3r_ChatGptAccountCore_hpp_

#include <nlohmann/json_fwd.hpp>

#include <functional>
#include <string>
#include <utility>
#include <vector>

namespace Slic3r { namespace GUI {

/** Text handling for the ChatGPT account: no network, no wx, no saved state. */
namespace ChatGptAccountCore {

/** The message of an OpenAI error body ({"error": …}); empty when there is none. */
std::string json_error_message(const std::string& body);

/** Error text for a failed request. Starts with "ChatGPT HTTP <status>", which the
 *  chat panel maps to advice (401/403, 429, 5xx). */
std::string http_error(unsigned status, const std::string& body);

/** Reads a Responses API event stream in pieces of any size: a piece may end inside
 *  a line or inside a UTF-8 character. */
class ResponsesStream
{
public:
    using DeltaFn = std::function<void(const std::string&)>;

    explicit ResponsesStream(DeltaFn on_delta = nullptr) : m_on_delta(std::move(on_delta)) {}

    /** The next bytes of the response body. */
    void feed(const char* data, size_t size);
    void feed(const std::string& data) { feed(data.data(), data.size()); }
    /** The body has ended; also reads a last line without a line break. */
    void finish();

    std::string text;
    std::string error;
    bool        completed{false};
    /** Function calls as (name, JSON arguments). */
    std::vector<std::pair<std::string, std::string>> calls;

private:
    void handle_line(std::string line);
    void handle_event(const nlohmann::json& event);
    void collect_output(const nlohmann::json& output);

    DeltaFn     m_on_delta;
    std::string m_pending; // bytes after the last line break
};

/** Model ids of a /v1/models answer. Throws when the body is not the expected JSON. */
std::vector<std::string> parse_models(const std::string& body);

/** The model to use: `want` when the account has it, else the first one for an unset
 *  or old local-model name. An empty catalog leaves `want` as it is. */
std::string pick_model(const std::string& want, const std::vector<std::string>& models);

/** True when a saved model name can be sent without looking at the catalog. */
bool is_chatgpt_model_name(const std::string& model);

enum class KeyLookup { Found, Missing, Unreadable };
/** Find the RSA key `kid` in a JWKS document. */
KeyLookup find_signing_key(const std::string& jwks, const std::string& kid, std::string& n_b64, std::string& e_b64);

} // namespace ChatGptAccountCore

}} // namespace

#endif
