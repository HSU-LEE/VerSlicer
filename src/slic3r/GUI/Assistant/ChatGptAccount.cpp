#include "ChatGptAccount.hpp"

#include "../UiDispatch.hpp"
#include "../I18N.hpp"
#include "AiPrivacyConsent.hpp"
#include "AssistantToolGateway.hpp"
#include "ChatGptAccountCore.hpp"

#include "libslic3r/Utils.hpp"
#include "slic3r/GUI/GUI_App.hpp"
#include "slic3r/Utils/Http.hpp"

#include <boost/algorithm/string.hpp>

#include <algorithm>
#include <cctype>
#include <boost/log/trivial.hpp>
#include <boost/filesystem.hpp>
#include <boost/nowide/fstream.hpp>

#include <nlohmann/json.hpp>

#include <openssl/bn.h>
#include <openssl/evp.h>
#include <openssl/rand.h>
#include <openssl/rsa.h>

#include <wx/utils.h>

#include <CoreFoundation/CoreFoundation.h>
#include <Security/Security.h>

#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <unistd.h>

#include <cctype>
#include <chrono>
#include <cstdint>
#include <cstdlib>
#include <ctime>
#include <iomanip>
#include <mutex>
#include <sstream>
#include <thread>

namespace Slic3r { namespace GUI {

using namespace ChatGptAccountCore;

namespace {

constexpr const char* kNoConsent = "AI privacy notice not accepted yet.";
constexpr const char* kNotLinked = "Connect a ChatGPT account first.";
constexpr const char* kExpired   = "ChatGPT sign-in has expired. Connect again.";

constexpr const char* kAuthAuthorize = "https://auth.openai.com/api/accounts/authorize";
constexpr const char* kAuthToken     = "https://auth.openai.com/api/accounts/oauth/token";
constexpr const char* kOidcDiscovery = "https://auth.openai.com/.well-known/openid-configuration";
constexpr const char* kIssuer        = "https://auth.openai.com";
constexpr const char* kResource      = "https://api.openai.com/v1";
constexpr const char* kResponsesUrl  = "https://api.openai.com/v1/responses";
constexpr const char* kModelsUrl     = "https://api.openai.com/v1/models";
constexpr const char* kAgentName     = "VerSlicer";
constexpr const char* kScope =
    "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";

/** Guards the saved session. Held only to copy or store fields, never during a
 *  request: the UI thread takes it in linked() and email(). */
std::mutex& session_mutex()
{
    static std::mutex m;
    return m;
}

/** One token renewal at a time. Always taken before session_mutex. */
std::mutex& refresh_mutex()
{
    static std::mutex m;
    return m;
}

struct Session
{
    bool             loaded{false};
    nlohmann::json   doc{nlohmann::json::object()};
};

Session& account_session()
{
    static Session s;
    return s;
}

std::string account_path()
{
    return (boost::filesystem::path(data_dir()) / "chatgpt_account.json").string();
}

// Older versions kept one install id here for ever; it now lives in the session.
std::string legacy_host_id_path()
{
    return (boost::filesystem::path(data_dir()) / "chatgpt_host_id").string();
}

// Tokens live in chatgpt_account.json (owner read/write only). Builds are not
// Developer ID signed, so a Keychain item is bound to one build's signature and
// macOS asked for the login password after every update. Sessions saved in the
// Keychain by older builds are migrated once, without ever showing that prompt.
constexpr const char* kKeychainService = "com.verslicer.chatgpt";
constexpr const char* kKeychainAccount = "session";

CFMutableDictionaryRef keychain_query()
{
    CFMutableDictionaryRef q = CFDictionaryCreateMutable(nullptr, 0, &kCFTypeDictionaryKeyCallBacks,
                                                         &kCFTypeDictionaryValueCallBacks);
    CFStringRef service = CFStringCreateWithCString(nullptr, kKeychainService, kCFStringEncodingUTF8);
    CFStringRef account = CFStringCreateWithCString(nullptr, kKeychainAccount, kCFStringEncodingUTF8);
    CFDictionarySetValue(q, kSecClass, kSecClassGenericPassword);
    CFDictionarySetValue(q, kSecAttrService, service);
    CFDictionarySetValue(q, kSecAttrAccount, account);
    CFRelease(service);
    CFRelease(account);
    return q;
}

/** Run a Keychain call without letting macOS show its password prompt. */
template<class Fn> auto without_keychain_prompt(Fn&& fn)
{
    Boolean was_allowed = true;
    SecKeychainGetUserInteractionAllowed(&was_allowed);
    SecKeychainSetUserInteractionAllowed(false);
    auto result = fn();
    SecKeychainSetUserInteractionAllowed(was_allowed);
    return result;
}

std::string legacy_keychain_read()
{
    return without_keychain_prompt([]() {
        CFMutableDictionaryRef q = keychain_query();
        CFDictionarySetValue(q, kSecReturnData, kCFBooleanTrue);
        CFDictionarySetValue(q, kSecMatchLimit, kSecMatchLimitOne);
        CFTypeRef   data = nullptr;
        std::string out;
        if (SecItemCopyMatching(q, &data) == errSecSuccess && data) {
            CFDataRef bytes = static_cast<CFDataRef>(data);
            out.assign(reinterpret_cast<const char*>(CFDataGetBytePtr(bytes)), static_cast<size_t>(CFDataGetLength(bytes)));
        }
        if (data)
            CFRelease(data);
        CFRelease(q);
        return out;
    });
}

void legacy_keychain_delete()
{
    without_keychain_prompt([]() {
        CFMutableDictionaryRef q = keychain_query();
        const OSStatus         st = SecItemDelete(q);
        CFRelease(q);
        return st;
    });
}

std::string url_encode(const std::string& value)
{
    std::ostringstream out;
    out << std::hex << std::uppercase;
    for (unsigned char c : value) {
        if (std::isalnum(c) || c == '-' || c == '_' || c == '.' || c == '~')
            out << static_cast<char>(c);
        else
            out << '%' << std::setw(2) << std::setfill('0') << static_cast<int>(c);
    }
    return out.str();
}

std::string base64url_encode(const unsigned char* data, size_t len)
{
    static const char* table = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    std::string out;
    out.reserve((len + 2) / 3 * 4);
    for (size_t i = 0; i < len; i += 3) {
        const unsigned int n = (static_cast<unsigned int>(data[i]) << 16)
            | ((i + 1 < len ? data[i + 1] : 0) << 8)
            | (i + 2 < len ? data[i + 2] : 0);
        out.push_back(table[(n >> 18) & 63]);
        out.push_back(table[(n >> 12) & 63]);
        if (i + 1 < len)
            out.push_back(table[(n >> 6) & 63]);
        if (i + 2 < len)
            out.push_back(table[n & 63]);
    }
    return out;
}

std::string base64url_decode(std::string in)
{
    for (char& c : in) {
        if (c == '-')
            c = '+';
        else if (c == '_')
            c = '/';
    }
    while (in.size() % 4)
        in.push_back('=');
    std::string out;
    out.reserve(in.size() * 3 / 4);
    auto val = [](char c) -> int {
        if (c >= 'A' && c <= 'Z') return c - 'A';
        if (c >= 'a' && c <= 'z') return c - 'a' + 26;
        if (c >= '0' && c <= '9') return c - '0' + 52;
        if (c == '+') return 62;
        if (c == '/') return 63;
        return -1;
    };
    for (size_t i = 0; i + 3 < in.size(); i += 4) {
        const int a = val(in[i]);
        const int b = val(in[i + 1]);
        const int c = val(in[i + 2]);
        const int d = val(in[i + 3]);
        if (a < 0 || b < 0)
            break;
        out.push_back(static_cast<char>((a << 2) | (b >> 4)));
        if (in[i + 2] != '=' && c >= 0)
            out.push_back(static_cast<char>(((b & 15) << 4) | (c >> 2)));
        if (in[i + 3] != '=' && c >= 0 && d >= 0)
            out.push_back(static_cast<char>(((c & 3) << 6) | d));
    }
    return out;
}

std::string random_token(size_t nbytes)
{
    std::vector<unsigned char> buf(nbytes);
    if (RAND_bytes(buf.data(), static_cast<int>(buf.size())) != 1)
        return {};
    return base64url_encode(buf.data(), buf.size());
}

std::string sha256_b64url(const std::string& input)
{
    unsigned char digest[EVP_MAX_MD_SIZE];
    unsigned int  len = 0;
    if (EVP_Digest(input.data(), input.size(), digest, &len, EVP_sha256(), nullptr) != 1)
        return {};
    return base64url_encode(digest, len);
}

std::string uuid_urn()
{
    unsigned char b[16];
    if (RAND_bytes(b, sizeof(b)) != 1)
        return {};
    b[6] = static_cast<unsigned char>((b[6] & 0x0f) | 0x40);
    b[8] = static_cast<unsigned char>((b[8] & 0x3f) | 0x80);
    std::ostringstream out;
    out << "urn:uuid:" << std::hex << std::setfill('0');
    for (int i = 0; i < 16; ++i) {
        if (i == 4 || i == 6 || i == 8 || i == 10)
            out << '-';
        out << std::setw(2) << static_cast<int>(b[i]);
    }
    return out.str();
}

bool write_private_file(const std::string& path, const std::string& body)
{
    const std::string tmp = path + ".tmp";
    {
        boost::system::error_code perm_ec;
        boost::filesystem::remove(tmp, perm_ec);
        { boost::nowide::ofstream touch(tmp, std::ios::binary); }
        boost::filesystem::permissions(tmp, boost::filesystem::owner_read | boost::filesystem::owner_write, perm_ec);
        boost::nowide::ofstream file(tmp, std::ios::binary | std::ios::trunc);
        if (!file)
            return false;
        file << body;
        if (!file)
            return false;
    }
    boost::system::error_code ec;
    boost::filesystem::permissions(tmp, boost::filesystem::owner_read | boost::filesystem::owner_write, ec);
    boost::filesystem::rename(tmp, path, ec);
    if (ec)
        return false;
    boost::filesystem::permissions(path, boost::filesystem::owner_read | boost::filesystem::owner_write, ec);
    return true;
}

std::string read_file(const std::string& path)
{
    boost::nowide::ifstream file(path, std::ios::binary);
    if (!file)
        return {};
    std::ostringstream ss;
    ss << file.rdbuf();
    return ss.str();
}

void load_session_locked()
{
    Session& s = account_session();
    if (s.loaded)
        return;
    s.loaded = true;
    s.doc    = nlohmann::json::object();
    std::string raw = read_file(account_path());
    bool        migrate = false;
    if (raw.empty()) {
        raw     = legacy_keychain_read();
        migrate = !raw.empty();
    }
    if (raw.empty())
        return;
    try {
        nlohmann::json parsed = nlohmann::json::parse(raw);
        if (parsed.is_object())
            s.doc = std::move(parsed);
    } catch (...) {
    }
    if (migrate && write_private_file(account_path(), raw))
        legacy_keychain_delete();
}

bool save_session_locked()
{
    return write_private_file(account_path(),
                              account_session().doc.dump(2, ' ', false, nlohmann::json::error_handler_t::replace));
}

/** Forget the sign-in, including the id OpenAI knew this Mac by. */
void clear_session_locked()
{
    account_session().loaded = true;
    account_session().doc    = nlohmann::json::object();
    legacy_keychain_delete();
    boost::system::error_code ec;
    boost::filesystem::remove(account_path(), ec);
    boost::filesystem::remove(legacy_host_id_path(), ec);
}

/** The id that OpenAI's sign-in needs for this Mac. It belongs to one ChatGPT
 *  connection: signing out deletes it, and the next connection gets a new one. */
std::string host_id()
{
    {
        std::lock_guard<std::mutex> lock(session_mutex());
        load_session_locked();
        const std::string saved = account_session().doc.value("ext_agent_host_id", "");
        if (!saved.empty())
            return saved;
    }
    return uuid_urn();
}

struct HttpResult
{
    std::string body;
    std::string error;
    unsigned    status{0};
};

/** Receives the response body in pieces while it arrives. */
using DataFn = std::function<void(const char* data, size_t size)>;

HttpResult http_request(const std::string& method, const std::string& url, const std::string& body,
                        const std::vector<std::pair<std::string, std::string>>& headers, long timeout_sec,
                        const std::shared_ptr<std::atomic<bool>>& cancel = nullptr,
                        const std::function<void(Http*)>& bind_http = nullptr,
                        const DataFn& on_data = nullptr)
{
    HttpResult out;
    // Every request to OpenAI goes through here: none may leave before the user agreed.
    if (!ai_privacy_consent_given()) {
        out.error = kNoConsent;
        return out;
    }
    size_t     passed_on = 0;
    const auto pass_on   = [&](const std::string& received) {
        if (on_data && received.size() > passed_on) {
            on_data(received.data() + passed_on, received.size() - passed_on);
            passed_on = received.size();
        }
    };
    Http http = method == "GET" ? Http::get(url) : Http::post(url);
    if (bind_http)
        bind_http(&http);
    http.tls_verify(true).timeout_connect(20).timeout_max(timeout_sec).size_limit(16 * 1024 * 1024);
    for (const auto& header : headers)
        http.header(header.first, header.second);
    if (method != "GET")
        http.set_post_body(body);
    if (cancel || on_data) {
        http.on_progress([&](Http::Progress progress, bool& stop) {
            if (cancel && cancel->load())
                stop = true;
            else
                pass_on(progress.buffer);
        });
    }
    http.on_error([&](std::string response, std::string error, unsigned status) {
            out.body   = std::move(response);
            out.error  = Http::is_tls_error(error)
                ? _u8L("The secure connection to OpenAI could not be verified, so nothing was sent. Check the date and time on this Mac. "
                       "On a company or school network that inspects traffic, use another network.")
                : std::move(error);
            out.status = status;
        })
        .on_complete([&](std::string response, unsigned status) {
            pass_on(response);
            out.body   = std::move(response);
            out.status = status;
        })
        .perform_sync();
    if (bind_http)
        bind_http(nullptr);
    return out;
}

/** What went wrong with a request that did not end in 2xx; empty when it did. */
std::string failure_text(const HttpResult& response)
{
    if (response.status >= 200 && response.status < 300)
        return {};
    if (response.status != 0)
        return http_error(response.status, response.body);
    return response.error.empty() ? "Could not connect to ChatGPT." : response.error;
}

/** OpenAI's signing keys, kept until an ID token names a key that is not among them. */
struct JwksCache
{
    std::mutex  mutex;
    std::string raw;
};

JwksCache& jwks_cache()
{
    static JwksCache c;
    return c;
}

/** Download the signing keys. Returns an empty string when that fails. */
std::string download_signing_keys()
{
    const HttpResult discovered = http_request("GET", kOidcDiscovery, {}, {}, 20);
    std::string      jwks_uri   = "https://auth.openai.com/.well-known/jwks.json";
    try {
        const nlohmann::json meta = nlohmann::json::parse(discovered.body);
        if (meta.contains("jwks_uri") && meta["jwks_uri"].is_string()
            && meta["jwks_uri"].get<std::string>().rfind("https://", 0) == 0)
            jwks_uri = meta["jwks_uri"].get<std::string>();
    } catch (...) {
    }
    const HttpResult keys = http_request("GET", jwks_uri, {}, {}, 20);
    return failure_text(keys).empty() ? keys.body : std::string();
}

/** Look `kid` up in the cached keys, fetching them (again) when it is not there. */
KeyLookup signing_key(const std::string& kid, std::string& n_b64, std::string& e_b64)
{
    std::lock_guard<std::mutex> lock(jwks_cache().mutex);
    std::string&                cached = jwks_cache().raw;
    if (!cached.empty() && find_signing_key(cached, kid, n_b64, e_b64) == KeyLookup::Found)
        return KeyLookup::Found;
    const std::string fresh  = download_signing_keys();
    const KeyLookup   result = find_signing_key(fresh, kid, n_b64, e_b64);
    if (result != KeyLookup::Unreadable)
        cached = fresh; // never keep a captive portal's page or a failed download
    return result;
}

bool verify_rs256(const std::string& signing_input, const std::string& signature, const std::string& n_b64,
                  const std::string& e_b64)
{
    const std::string n_raw = base64url_decode(n_b64);
    const std::string e_raw = base64url_decode(e_b64);
    if (n_raw.empty() || e_raw.empty())
        return false;

    BIGNUM* n = BN_bin2bn(reinterpret_cast<const unsigned char*>(n_raw.data()), static_cast<int>(n_raw.size()), nullptr);
    BIGNUM* e = BN_bin2bn(reinterpret_cast<const unsigned char*>(e_raw.data()), static_cast<int>(e_raw.size()), nullptr);
    if (!n || !e) {
        BN_free(n);
        BN_free(e);
        return false;
    }

    RSA* rsa = RSA_new();
    if (!rsa || RSA_set0_key(rsa, n, e, nullptr) != 1) {
        RSA_free(rsa);
        BN_free(n);
        BN_free(e);
        return false;
    }

    EVP_PKEY* pkey = EVP_PKEY_new();
    if (!pkey || EVP_PKEY_assign_RSA(pkey, rsa) != 1) {
        RSA_free(rsa);
        EVP_PKEY_free(pkey);
        return false;
    }

    EVP_MD_CTX* md = EVP_MD_CTX_new();
    const bool ok = md && EVP_DigestVerifyInit(md, nullptr, EVP_sha256(), nullptr, pkey) == 1
        && EVP_DigestVerifyUpdate(md, signing_input.data(), signing_input.size()) == 1
        && EVP_DigestVerifyFinal(md, reinterpret_cast<const unsigned char*>(signature.data()), signature.size()) == 1;
    EVP_MD_CTX_free(md);
    EVP_PKEY_free(pkey);
    return ok;
}

bool audience_matches(const nlohmann::json& payload, const std::string& client_id)
{
    if (!payload.contains("aud"))
        return false;
    if (payload["aud"].is_string())
        return payload["aud"].get<std::string>() == client_id;
    if (payload["aud"].is_array()) {
        for (const auto& item : payload["aud"]) {
            if (item.is_string() && item.get<std::string>() == client_id)
                return true;
        }
    }
    return false;
}

/** The payload of an ID token, unchecked; an empty object when it cannot be read. */
nlohmann::json id_token_payload(const std::string& id_token)
{
    const auto first  = id_token.find('.');
    const auto second = first == std::string::npos ? std::string::npos : id_token.find('.', first + 1);
    if (second == std::string::npos)
        return nlohmann::json::object();
    nlohmann::json payload = nlohmann::json::parse(base64url_decode(id_token.substr(first + 1, second - first - 1)), nullptr, false);
    return payload.is_object() ? payload : nlohmann::json::object();
}

/** With `keys_optional`, a failed download of OpenAI's keys does not reject the token:
 *  it came straight from the token endpoint over a verified connection, which OpenID
 *  Connect accepts in place of the signature. */
std::string validate_id_token(const std::string& id_token, const std::string& client_id, const std::string& nonce,
                              bool keys_optional, std::string* email_out, std::string* subject_out,
                              std::string* plan_out = nullptr)
{
    const auto first = id_token.find('.');
    const auto second = first == std::string::npos ? std::string::npos : id_token.find('.', first + 1);
    if (first == std::string::npos || second == std::string::npos)
        return "ChatGPT ID token is malformed.";
    const std::string signing_input = id_token.substr(0, second);
    const std::string signature     = base64url_decode(id_token.substr(second + 1));
    nlohmann::json    header;
    nlohmann::json    payload;
    try {
        header  = nlohmann::json::parse(base64url_decode(id_token.substr(0, first)));
        payload = nlohmann::json::parse(base64url_decode(id_token.substr(first + 1, second - first - 1)));
    } catch (...) {
        return "ChatGPT ID token could not be read.";
    }
    if (header.value("alg", "") != "RS256")
        return "ChatGPT ID token algorithm is not RS256.";
    const std::string kid = header.value("kid", "");
    if (kid.empty() || signature.empty())
        return "ChatGPT ID token is missing a signing key.";

    std::string n_b64;
    std::string e_b64;
    const KeyLookup key = signing_key(kid, n_b64, e_b64);
    if (key == KeyLookup::Unreadable) {
        if (!keys_optional)
            return "Could not download OpenAI signing keys.";
        BOOST_LOG_TRIVIAL(warning) << "ChatGPT: signing keys unavailable, relying on the verified connection";
    } else if (key == KeyLookup::Missing || !verify_rs256(signing_input, signature, n_b64, e_b64)) {
        return "ChatGPT ID token signature is invalid.";
    }
    if (payload.value("iss", "") != kIssuer)
        return "ChatGPT ID token issuer is invalid.";
    if (!audience_matches(payload, client_id))
        return "ChatGPT ID token audience does not match this app.";
    if (!nonce.empty() && payload.value("nonce", "") != nonce)
        return "ChatGPT ID token nonce does not match.";
    const auto exp = payload.value("exp", static_cast<int64_t>(0));
    if (exp > 0 && exp <= static_cast<int64_t>(std::time(nullptr)))
        return "ChatGPT ID token has expired.";
    const std::string subject = payload.value("sub", "");
    if (subject.empty())
        return "ChatGPT ID token has no account id.";
    if (subject_out)
        *subject_out = subject;
    if (email_out && payload.contains("email") && payload["email"].is_string())
        *email_out = payload["email"].get<std::string>();
    if (plan_out) {
        // OpenAI puts the ChatGPT plan ("free", "plus", "pro", "team", ...) in this claim.
        const auto auth = payload.find("https://api.openai.com/auth");
        if (auth != payload.end() && auth->is_object() && auth->contains("chatgpt_plan_type")
            && (*auth)["chatgpt_plan_type"].is_string())
            *plan_out = (*auth)["chatgpt_plan_type"].get<std::string>();
    }
    return {};
}

std::string query_value(const std::string& query, const std::string& key)
{
    const std::string needle = key + "=";
    size_t            pos    = 0;
    while (pos < query.size()) {
        if (query.compare(pos, needle.size(), needle) == 0) {
            const size_t start = pos + needle.size();
            const size_t end   = query.find('&', start);
            std::string  raw   = query.substr(start, end == std::string::npos ? std::string::npos : end - start);
            std::string  out;
            for (size_t i = 0; i < raw.size(); ++i) {
                if (raw[i] == '%' && i + 2 < raw.size()) {
                    out.push_back(static_cast<char>(std::strtol(raw.substr(i + 1, 2).c_str(), nullptr, 16)));
                    i += 2;
                } else if (raw[i] == '+') {
                    out.push_back(' ');
                } else {
                    out.push_back(raw[i]);
                }
            }
            return out;
        }
        const size_t next = query.find('&', pos);
        if (next == std::string::npos)
            break;
        pos = next + 1;
    }
    return {};
}

struct CallbackResult
{
    std::string error;
    std::string code;
    std::string state;
    std::string client_id;
    std::string scope;
    int         client{-1}; // browser connection, kept open until sign-in finishes
    bool        denied{false}; // the user cancelled in the browser
};

/** Answer the browser with the real outcome, then close the connection. */
void send_callback_page(int client, bool ok, bool denied)
{
    if (client < 0)
        return;
    const std::string title = ok ? _u8L("Connected") : denied ? _u8L("Connection cancelled") : _u8L("Connection failed");
    const std::string body  = ok
        ? _u8L("Your ChatGPT account is connected to VerSlicer. Close this window and return to the app.")
        : denied ? _u8L("You did not press Allow in the browser. Close this window and connect again from VerSlicer.")
                 : _u8L("Sign-in did not finish. Return to VerSlicer to see why, then connect again.");
    const char* mark = ok ? "✓" : "!";
    const char* tone = ok ? "#FF8F4A" : "#E14747";
    const std::string html = std::string(
        "<!doctype html><html><head><meta charset=\"utf-8\">"
        "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
        "<title>VerSlicer</title>"
        "<style>"
        "html,body{margin:0;height:100%;background:#f6f6f6;color:#363636;"
        "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;}"
        "main{min-height:100%;display:flex;align-items:center;justify-content:center;padding:24px;}"
        "section{width:min(420px,100%);background:#fff;border:1px solid #eee;border-radius:16px;"
        "padding:36px 32px 32px;text-align:center;box-shadow:0 8px 28px rgba(0,0,0,.06);}"
        ".mark{width:56px;height:56px;margin:0 auto 18px;border-radius:50%;background:") + tone + ";"
        "color:#fff;font-size:28px;line-height:56px;font-weight:700;}"
        "h1{margin:0 0 10px;font-size:22px;font-weight:650;letter-spacing:-.02em;}"
        "p{margin:0;color:#6b6b6b;font-size:15px;line-height:1.55;}"
        ".brand{margin-top:22px;color:#acacac;font-size:12px;letter-spacing:.08em;}"
        "</style></head><body><main><section><div class=\"mark\">"
        + mark + "</div><h1>" + title + "</h1><p>" + body
        + "</p><div class=\"brand\">VERSLICER</div></section></main></body></html>";
    const std::string response = "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nConnection: close\r\nContent-Length: "
        + std::to_string(html.size()) + "\r\n\r\n" + html;
    ::send(client, response.data(), response.size(), 0);
    ::close(client);
}

constexpr const char* kSignInCancelled = "ChatGPT sign-in was cancelled.";

/** Wait up to 3 minutes for GET /auth/callback, or until `cancel` is set. Browsers also open empty
 *  speculative connections and ask for /favicon.ico; those are answered and
 *  skipped instead of being taken for the callback. */
CallbackResult wait_for_callback(int listen_fd, const std::shared_ptr<std::atomic<bool>>& cancel)
{
    CallbackResult out;
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::minutes(3);
    for (;;) {
        const auto left = std::chrono::duration_cast<std::chrono::milliseconds>(deadline - std::chrono::steady_clock::now()).count();
        if (left <= 0) {
            out.error = "ChatGPT sign-in timed out.";
            return out;
        }
        if (cancel && cancel->load()) {
            out.error = kSignInCancelled;
            return out;
        }
        fd_set fds;
        FD_ZERO(&fds);
        FD_SET(listen_fd, &fds);
        timeval wait{0, 200 * 1000}; // short, to notice `cancel`
        if (::select(listen_fd + 1, &fds, nullptr, nullptr, &wait) <= 0)
            continue;
        const int client = ::accept(listen_fd, nullptr, nullptr);
        if (client < 0)
            continue;
        timeval rcv{5, 0};
        setsockopt(client, SOL_SOCKET, SO_RCVTIMEO, &rcv, sizeof(rcv));
        std::string request;
        char        buf[1024];
        while (request.find("\r\n\r\n") == std::string::npos && request.size() < 8192) {
            const ssize_t n = ::recv(client, buf, sizeof(buf), 0);
            if (n <= 0)
                break;
            request.append(buf, buf + n);
        }
        if (request.rfind("GET /auth/callback?", 0) != 0) {
            static const std::string not_found = "HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n";
            if (!request.empty())
                ::send(client, not_found.data(), not_found.size(), 0);
            ::close(client);
            continue;
        }
        out.client = client;
        const auto line_end = request.find("\r\n");
        const std::string line = request.substr(0, line_end);
        const auto qpos = line.find('?');
        const auto sp   = line.find(' ', qpos);
        const std::string query = line.substr(qpos + 1, sp == std::string::npos ? std::string::npos : sp - qpos - 1);
        out.code      = query_value(query, "code");
        out.state     = query_value(query, "state");
        out.client_id = query_value(query, "client_id");
        out.scope     = query_value(query, "scope");
        out.error     = query_value(query, "error");
        if (!out.error.empty()) {
            out.denied = true;
            const std::string desc = query_value(query, "error_description");
            if (!desc.empty())
                out.error = desc;
            return out;
        }
        if (out.code.empty())
            out.error = "ChatGPT did not return an authorization code.";
        return out;
    }
}

bool scope_allows_inference(const std::string& scope)
{
    return scope.find("chatgpt.tokens.use.direct") != std::string::npos;
}

std::string apply_token_response(const nlohmann::json& token, const std::string& client_id, const std::string& nonce,
                                 const std::string& host, const std::shared_ptr<std::atomic<bool>>& cancel)
{
    const std::string access  = token.value("access_token", "");
    const std::string refresh = token.value("refresh_token", "");
    const std::string id_token = token.value("id_token", "");
    const std::string scope   = token.value("scope", "");
    if (access.empty() || id_token.empty())
        return "ChatGPT token response was incomplete.";
    if (!scope_allows_inference(scope))
        return "ChatGPT plan use was not granted. Allow it in the browser and try again.";

    std::string email;
    std::string subject;
    std::string plan;
    const std::string id_error = validate_id_token(id_token, client_id, nonce, false, &email, &subject, &plan);
    if (!id_error.empty())
        return id_error;

    std::lock_guard<std::mutex> lock(session_mutex());
    if (cancel && cancel->load())
        return kSignInCancelled;
    load_session_locked();
    const std::string previous_subject = account_session().doc.value("subject", "");
    if (!previous_subject.empty() && previous_subject != subject)
        return "ChatGPT account does not match the saved sign-in.";

    const int64_t now = static_cast<int64_t>(std::time(nullptr));
    account_session().doc["email"]             = email;
    account_session().doc["plan_type"]         = plan;
    account_session().doc["issuer"]            = kIssuer;
    account_session().doc["subject"]           = subject;
    account_session().doc["client_id"]         = client_id;
    account_session().doc["ext_agent_host_id"] = host;
    account_session().doc["id_token"]          = id_token;
    account_session().doc["access_token"]      = access;
    if (!refresh.empty())
        account_session().doc["refresh_token"] = refresh;
    account_session().doc["token_type"] = token.value("token_type", "Bearer");
    account_session().doc["expires_in"] = token.value("expires_in", 3600);
    account_session().doc["expires_at"] = now + token.value("expires_in", 3600);
    account_session().doc["scope"]      = scope;
    account_session().doc["saved_at"]   = now;
    if (!save_session_locked())
        return "Could not store the ChatGPT sign-in on this Mac.";
    return {};
}

/** The fields of the saved session that a request or a renewal needs. */
struct TokenSnapshot
{
    std::string access;
    std::string refresh;
    std::string client_id;
    std::string subject;
    std::string id_token;
    int64_t     expires_at{0};

    bool expires_soon() const { return expires_at > 0 && static_cast<int64_t>(std::time(nullptr)) + 120 >= expires_at; }
};

TokenSnapshot token_snapshot()
{
    std::lock_guard<std::mutex> lock(session_mutex());
    load_session_locked();
    const nlohmann::json& doc = account_session().doc;
    return {doc.value("access_token", ""), doc.value("refresh_token", ""), doc.value("client_id", ""),
            doc.value("subject", ""),      doc.value("id_token", ""),      doc.value("expires_at", static_cast<int64_t>(0))};
}

/** Change the saved session unless the user signed out or connected another account
 *  since `refresh_token` was read. Returns an error text, empty on success. */
std::string store_if_unchanged(const std::string& refresh_token, const std::function<void(nlohmann::json&)>& change)
{
    std::lock_guard<std::mutex> lock(session_mutex());
    if (account_session().doc.value("refresh_token", "") != refresh_token)
        return kNotLinked;
    change(account_session().doc);
    return save_session_locked() ? "" : "Could not store the renewed ChatGPT sign-in.";
}

/** Renew the access token of `old`. Call with refresh_mutex held and session_mutex free. */
std::string refresh_account_session(const TokenSnapshot& old)
{
    if (old.refresh.empty() || old.client_id.empty())
        return kExpired;
    const std::string form = "grant_type=refresh_token&client_id=" + url_encode(old.client_id)
        + "&refresh_token=" + url_encode(old.refresh) + "&resource=" + url_encode(kResource);
    const HttpResult response = http_request(
        "POST", kAuthToken, form, {{"Content-Type", "application/x-www-form-urlencoded"}}, 30);
    if (response.status == 400 || response.status == 401) {
        // The refresh token was revoked or expired (e.g. invalid_grant). Keeping it
        // would show the account as connected while every request fails, so forget
        // it and let the panel offer Connect again.
        BOOST_LOG_TRIVIAL(warning) << "ChatGPT refresh rejected (HTTP " << response.status << "): "
                                   << json_error_message(response.body) << "; clearing saved sign-in";
        std::lock_guard<std::mutex> lock(session_mutex());
        if (account_session().doc.value("refresh_token", "") == old.refresh)
            clear_session_locked();
        return kExpired;
    }
    const std::string failed = failure_text(response);
    if (!failed.empty())
        return failed;
    try {
        const nlohmann::json token   = nlohmann::json::parse(response.body);
        const std::string    access  = token.value("access_token", "");
        const std::string    id_token = token.value("id_token", "");
        if (!id_token.empty() && id_token_payload(id_token).value("sub", "") != old.subject)
            return "Renewed ChatGPT account does not match.";

        // OpenAI accepts each refresh token once. Save the new one before anything
        // else can fail, or the next renewal would end the sign-in.
        std::string current = old.refresh;
        if (token.contains("refresh_token") && token["refresh_token"].is_string()) {
            const std::string next = token["refresh_token"].get<std::string>();
            const std::string store_error = store_if_unchanged(current, [&](nlohmann::json& doc) { doc["refresh_token"] = next; });
            if (!store_error.empty())
                return store_error;
            current = next;
        }
        std::string email;
        std::string subject;
        std::string plan;
        if (!id_token.empty()) {
            const std::string id_error = validate_id_token(id_token, old.client_id, "", true, &email, &subject, &plan);
            if (!id_error.empty())
                return id_error;
        }
        return store_if_unchanged(current, [&](nlohmann::json& doc) {
            if (!access.empty())
                doc["access_token"] = access;
            if (!id_token.empty())
                doc["id_token"] = id_token;
            if (!email.empty())
                doc["email"] = email;
            if (!plan.empty())
                doc["plan_type"] = plan;
            doc["expires_at"] = static_cast<int64_t>(std::time(nullptr)) + token.value("expires_in", 3600);
            if (token.contains("scope") && token["scope"].is_string())
                doc["scope"] = token["scope"];
        });
    } catch (...) {
        return "ChatGPT renewal response could not be read.";
    }
}

/** A usable access token, renewed when it expires soon or equals `rejected` (one the
 *  API has just refused). Blocks on the network; never call it on the UI thread. */
std::string access_token(std::string& error, const std::string& rejected = {})
{
    const auto usable = [&rejected](const TokenSnapshot& t) { return !t.expires_soon() && t.access != rejected; };
    TokenSnapshot current = token_snapshot();
    if (!current.access.empty() && !usable(current)) {
        std::lock_guard<std::mutex> lock(refresh_mutex());
        current = token_snapshot(); // another thread may have renewed it meanwhile
        if (!current.access.empty() && !usable(current)) {
            error = refresh_account_session(current);
            if (!error.empty())
                return {};
            current = token_snapshot();
        }
    }
    if (current.access.empty())
        error = kNotLinked;
    return current.access;
}

/** An API request with the account's token. When OpenAI refuses the token (HTTP 401:
 *  password changed, signed out everywhere) it is renewed once and the request repeated. */
HttpResult authorized_request(const std::string& method, const std::string& url, const std::string& body,
                              std::vector<std::pair<std::string, std::string>> headers, long timeout_sec,
                              const std::shared_ptr<std::atomic<bool>>& cancel, const std::function<void(Http*)>& bind_http,
                              const DataFn& on_data = nullptr)
{
    HttpResult out;
    if (!ai_privacy_consent_given()) {
        out.error = kNoConsent;
        return out;
    }
    std::string token = access_token(out.error);
    if (token.empty())
        return out;
    headers.emplace_back("Authorization", "Bearer " + token);
    out = http_request(method, url, body, headers, timeout_sec, cancel, bind_http, on_data);
    if (out.status != 401 || (cancel && cancel->load()))
        return out;
    std::string error;
    token = access_token(error, token);
    if (token.empty()) {
        out        = HttpResult{};
        out.error  = error;
        return out;
    }
    headers.back().second = "Bearer " + token;
    return http_request(method, url, body, headers, timeout_sec, cancel, bind_http, on_data);
}

/** The account's models, kept for some minutes: a chat turn can take dozens of
 *  requests, and each used to ask for the list again. */
struct ModelCatalog
{
    std::mutex                            mutex;
    std::vector<std::string>              names;
    std::string                           subject;
    std::chrono::steady_clock::time_point at{};
};

ModelCatalog& model_catalog()
{
    static ModelCatalog c;
    return c;
}

std::vector<std::string> fetch_models(std::string& error, const std::shared_ptr<std::atomic<bool>>& cancel = nullptr,
                                      const std::function<void(Http*)>& bind_http = nullptr)
{
    const HttpResult response = authorized_request("GET", kModelsUrl, {}, {}, 30, cancel, bind_http);
    error = failure_text(response);
    if (!error.empty())
        return {};
    std::vector<std::string> names;
    try {
        names = parse_models(response.body);
    } catch (...) {
        error = "ChatGPT model list could not be read.";
        return {};
    }
    if (names.empty()) {
        error = "This ChatGPT account has no models for VerSlicer.";
        return {};
    }
    const std::string           subject = token_snapshot().subject;
    std::lock_guard<std::mutex> lock(model_catalog().mutex);
    model_catalog().names   = names;
    model_catalog().subject = subject;
    model_catalog().at      = std::chrono::steady_clock::now();
    return names;
}

std::vector<std::string> cached_models()
{
    const std::string           subject = token_snapshot().subject;
    std::lock_guard<std::mutex> lock(model_catalog().mutex);
    if (model_catalog().subject != subject || std::chrono::steady_clock::now() - model_catalog().at > std::chrono::minutes(10))
        return {};
    return model_catalog().names;
}

nlohmann::json responses_tools(const std::string& tools_json)
{
    nlohmann::json functions = nlohmann::json::array();
    if (tools_json.empty())
        return functions;
    try {
        const nlohmann::json tools = nlohmann::json::parse(tools_json);
        if (!tools.is_array())
            return functions;
        for (const auto& tool : tools) {
            const nlohmann::json& fn = tool.contains("function") && tool["function"].is_object() ? tool["function"] : tool;
            if (!fn.contains("name") || !fn["name"].is_string())
                continue;
            nlohmann::json parameters = fn.contains("parameters") ? fn["parameters"] : nlohmann::json::object();
            if (!parameters.is_object())
                parameters = nlohmann::json::object();
            if (!parameters.contains("type") || !parameters["type"].is_string())
                parameters["type"] = "object";
            if (!parameters.contains("properties") || !parameters["properties"].is_object())
                parameters["properties"] = nlohmann::json::object();
            functions.push_back({
                {"type", "function"},
                {"name", fn["name"]},
                {"description", fn.value("description", "Slicer action")},
                {"parameters", std::move(parameters)},
            });
        }
    } catch (...) {
    }
    return functions;
}

std::string actions_from_calls(const std::string& prose, const std::vector<std::pair<std::string, std::string>>& calls)
{
    if (calls.empty())
        return prose;
    nlohmann::json actions = nlohmann::json::array();
    std::string    errors;
    for (const auto& call : calls) {
        nlohmann::json args = nlohmann::json::object();
        try {
            nlohmann::json parsed = nlohmann::json::parse(call.second);
            if (parsed.is_object())
                args = std::move(parsed);
        } catch (...) {
        }
        AssistantNormalizedTool normalized;
        try {
            normalized = AssistantToolGateway::normalize(call.first, args);
        } catch (const std::exception&) {
            // An argument of the wrong type, e.g. "preset": null.
            normalized.ok    = false;
            normalized.error = call.first + ": an argument has the wrong type";
        }
        if (!normalized.ok) {
            if (!errors.empty())
                errors += " ";
            errors += normalized.error;
            continue;
        }
        actions.push_back(normalized.action);
    }
    if (actions.empty())
        return prose.empty() ? errors : prose;
    nlohmann::json root = {{"message", prose.empty() ? errors : prose}, {"done", false}, {"actions", std::move(actions)}};
    return root.dump(-1, ' ', false, nlohmann::json::error_handler_t::replace);
}

} // namespace

bool ChatGptAccount::linked()
{
    std::lock_guard<std::mutex> lock(session_mutex());
    load_session_locked();
    return !account_session().doc.value("access_token", "").empty()
        && scope_allows_inference(account_session().doc.value("scope", ""));
}

std::string ChatGptAccount::plan_type()
{
    std::lock_guard<std::mutex> lock(session_mutex());
    load_session_locked();
    return account_session().doc.value("plan_type", "");
}

bool ChatGptAccount::plan_known_unsupported()
{
    std::string plan = plan_type();
    std::transform(plan.begin(), plan.end(), plan.begin(), [](unsigned char c) { return char(std::tolower(c)); });
    // Unknown plan: do not guess. Only the free plan lacks Codex/model access through sign-in.
    return plan == "free" || plan == "guest";
}

std::string ChatGptAccount::email()
{
    std::lock_guard<std::mutex> lock(session_mutex());
    load_session_locked();
    return account_session().doc.value("email", "");
}

void ChatGptAccount::sign_out()
{
    std::lock_guard<std::mutex> lock(session_mutex());
    clear_session_locked();
}

/** Everything after the browser callback: checks and the token exchange. */
static std::string finish_sign_in(const CallbackResult& callback, const std::string& state, bool fresh,
                           const std::string& saved_client, const std::string& verifier,
                           const std::string& redirect, const std::string& nonce, const std::string& host,
                           const std::shared_ptr<std::atomic<bool>>& cancel)
{
    if (!callback.error.empty())
        return callback.error;
    if (callback.state != state)
        return "ChatGPT sign-in state did not match.";

    std::string issued = callback.client_id.empty() ? saved_client : callback.client_id;
    if (fresh && (issued.empty() || issued == "dynamic_agent_client"))
        return "ChatGPT did not finish registering VerSlicer.";
    if (!fresh && !callback.client_id.empty() && callback.client_id != saved_client)
        return "ChatGPT returned a different app registration.";

    const std::string form = "grant_type=authorization_code&client_id=" + url_encode(issued)
        + "&code=" + url_encode(callback.code)
        + "&code_verifier=" + url_encode(verifier)
        + "&redirect_uri=" + url_encode(redirect)
        + "&resource=" + url_encode(kResource);
    const HttpResult token_http = http_request(
        "POST", kAuthToken, form, {{"Content-Type", "application/x-www-form-urlencoded"}}, 30, cancel);
    if (cancel && cancel->load())
        return kSignInCancelled;
    if (token_http.status == 0)
        return failure_text(token_http);
    if (token_http.status < 200 || token_http.status >= 300) {
        const std::string message = json_error_message(token_http.body);
        return message.empty() ? "ChatGPT token exchange failed." : message;
    }
    try {
        return apply_token_response(nlohmann::json::parse(token_http.body), issued, nonce, host, cancel);
    } catch (...) {
        return "ChatGPT token response could not be read.";
    }
}

std::string ChatGptAccount::sign_in(const std::shared_ptr<std::atomic<bool>>& cancel)
{
    if (!ai_privacy_consent_given())
        return kNoConsent;
    const std::string host = host_id();
    if (host.empty())
        return "Could not create a host id for ChatGPT sign-in.";

    std::string saved_client;
    std::string id_hint;
    std::string login_hint;
    {
        std::lock_guard<std::mutex> lock(session_mutex());
        load_session_locked();
        saved_client = account_session().doc.value("client_id", "");
        id_hint      = account_session().doc.value("id_token", "");
        login_hint   = account_session().doc.value("email", "");
    }
    const bool        fresh = saved_client.empty();
    const std::string client_id = fresh ? "dynamic_agent_client" : saved_client;

    int listen_fd = ::socket(AF_INET, SOCK_STREAM, 0);
    if (listen_fd < 0)
        return "Could not open the ChatGPT sign-in callback.";
    int yes = 1;
    setsockopt(listen_fd, SOL_SOCKET, SO_REUSEADDR, &yes, sizeof(yes));
    sockaddr_in addr{};
    addr.sin_family      = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    addr.sin_port        = 0;
    if (::bind(listen_fd, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) != 0 || ::listen(listen_fd, 1) != 0) {
        ::close(listen_fd);
        return "Could not listen for the ChatGPT sign-in callback.";
    }
    sockaddr_in bound{};
    socklen_t   bound_len = sizeof(bound);
    ::getsockname(listen_fd, reinterpret_cast<sockaddr*>(&bound), &bound_len);
    const int         port = ntohs(bound.sin_port);
    const std::string redirect = "http://127.0.0.1:" + std::to_string(port) + "/auth/callback";
    const std::string state    = random_token(24);
    const std::string nonce    = random_token(24);
    const std::string verifier = random_token(48);
    const std::string challenge = sha256_b64url(verifier);
    if (state.empty() || nonce.empty() || verifier.empty() || challenge.empty()) {
        ::close(listen_fd);
        return "Could not start ChatGPT sign-in.";
    }

    std::ostringstream url;
    url << kAuthAuthorize
        << "?client_id=" << url_encode(client_id)
        << "&response_type=code"
        << "&redirect_uri=" << url_encode(redirect)
        << "&scope=" << url_encode(kScope)
        << "&resource=" << url_encode(kResource)
        << "&state=" << url_encode(state)
        << "&nonce=" << url_encode(nonce)
        << "&code_challenge_method=S256"
        << "&code_challenge=" << url_encode(challenge)
        << "&ext_agent_host_id=" << url_encode(host);
    if (fresh)
        url << "&agent_name_hint=" << url_encode(kAgentName);
    else {
        if (!id_hint.empty())
            url << "&id_token_hint=" << url_encode(id_hint);
        if (!login_hint.empty())
            url << "&login_hint=" << url_encode(login_hint);
    }

    const std::string authorize = url.str();
    if (wxTheApp) {
        post_to_ui([authorize]() {
            if (!wxGetApp().is_closing())
                wxLaunchDefaultBrowser(wxString::FromUTF8(authorize));
        });
    }

    const CallbackResult callback = wait_for_callback(listen_fd, cancel);
    ::close(listen_fd);
    const std::string result = finish_sign_in(callback, state, fresh, saved_client, verifier, redirect, nonce, host, cancel);
    send_callback_page(callback.client, result.empty(), callback.denied);
    return result;
}

/** ChatGptAccount::complete(), which also catches what this throws. */
static ChatGptCompletion complete_impl(const std::string& model, const std::vector<ChatGptTurn>& messages,
                                       const std::string& tools_json, const std::shared_ptr<std::atomic<bool>>& cancel,
                                       const std::function<void(const std::string&)>& on_delta,
                                       const std::function<void(Http*)>& bind_http)
{
    ChatGptCompletion out;
    if (!ai_privacy_consent_given()) {
        out.error = kNoConsent;
        return out;
    }

    std::vector<std::string> catalog = cached_models();
    if (catalog.empty()) {
        std::string list_error;
        catalog = fetch_models(list_error, cancel, bind_http);
        // The list is only needed to choose a model: when just the list is down, a
        // saved model name still works.
        if (catalog.empty() && !(is_chatgpt_model_name(model) && list_error.rfind("ChatGPT HTTP 5", 0) == 0)) {
            out.error = cancel && cancel->load() ? "Request cancelled" : list_error;
            return out;
        }
    }
    out.model = pick_model(model, catalog);

    std::string    instructions;
    nlohmann::json input = nlohmann::json::array();
    const nlohmann::json functions = responses_tools(tools_json);
    if (!functions.empty()) {
        input.push_back({
            {"type", "additional_tools"},
            {"role", "developer"},
            {"tools",
             nlohmann::json::array({{{"type", "namespace"},
                                     {"name", "functions"},
                                     {"description", "Slicer actions VerSlicer can run."},
                                     {"tools", functions}}})},
        });
    }
    for (const ChatGptTurn& message : messages) {
        if (message.role == "system") {
            if (!instructions.empty())
                instructions += "\n";
            instructions += message.content;
        } else if (!message.content.empty()) {
            const std::string role = message.role == "assistant" ? "assistant" : "user";
            input.push_back({{"role", role}, {"content", message.content}});
        }
    }
    if (input.empty() && instructions.empty()) {
        out.error = "Nothing to send to ChatGPT.";
        return out;
    }

    nlohmann::json body = {{"model", out.model}, {"store", false}, {"stream", true}, {"input", std::move(input)}};
    if (!instructions.empty())
        body["instructions"] = instructions;

    if (cancel && cancel->load()) {
        out.error = "Request cancelled";
        return out;
    }

    ResponsesStream  parsed(on_delta);
    const HttpResult response = authorized_request(
        "POST", kResponsesUrl, body.dump(-1, ' ', false, nlohmann::json::error_handler_t::replace),
        {{"Content-Type", "application/json"}, {"Accept", "text/event-stream"}}, 180, cancel, bind_http,
        [&parsed](const char* data, size_t size) { parsed.feed(data, size); });
    if (cancel && cancel->load()) {
        out.error = "Request cancelled";
        return out;
    }
    out.http_status = response.status;
    out.error       = failure_text(response);
    if (!out.error.empty()) {
        if (response.status == 404) {
            // The model may have been withdrawn: ask for the list again next time.
            std::lock_guard<std::mutex> lock(model_catalog().mutex);
            model_catalog().names.clear();
        }
        return out;
    }
    parsed.finish();

    if (!parsed.error.empty()) {
        out.error = parsed.error;
        return out;
    }
    if (!parsed.completed) {
        out.error = "ChatGPT stream ended before the reply finished.";
        return out;
    }
    out.text = actions_from_calls(parsed.text, parsed.calls);
    if (out.text.empty())
        out.error = "ChatGPT returned an empty reply.";
    return out;
}

std::vector<std::string> ChatGptAccount::list_models(std::string* error)
{
    std::string                    failed;
    const std::vector<std::string> names = fetch_models(failed);
    if (error)
        *error = failed;
    return names;
}

ChatGptCompletion ChatGptAccount::complete(const std::string& model, const std::vector<ChatGptTurn>& messages,
                                           const std::string& tools_json,
                                           const std::shared_ptr<std::atomic<bool>>& cancel,
                                           const std::function<void(const std::string&)>& on_delta,
                                           const std::function<void(Http*)>& bind_http)
{
    // Callers run this on bare threads, where an exception would end the app.
    try {
        return complete_impl(model, messages, tools_json, cancel, on_delta, bind_http);
    } catch (const std::exception& e) {
        BOOST_LOG_TRIVIAL(error) << "ChatGPT request threw: " << e.what();
    } catch (...) {
        BOOST_LOG_TRIVIAL(error) << "ChatGPT request threw an unknown exception";
    }
    ChatGptCompletion out;
    out.error = "ChatGPT returned an empty reply.";
    return out;
}

}} // namespace
