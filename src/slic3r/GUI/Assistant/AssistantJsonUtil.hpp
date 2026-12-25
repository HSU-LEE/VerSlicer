#ifndef slic3r_AssistantJsonUtil_hpp_
#define slic3r_AssistantJsonUtil_hpp_

#include <nlohmann/json.hpp>

#include <algorithm>
#include <cctype>
#include <cmath>
#include <optional>
#include <string>

namespace Slic3r { namespace GUI {

/** Reads of model-written JSON that never throw. nlohmann's value() uses its
 *  default only for a missing key; null or a wrong type is an exception. */
namespace AssistantJson {

inline std::string str(const nlohmann::json& j, const char* key, const std::string& def = {})
{
    if (!j.is_object())
        return def;
    const auto it = j.find(key);
    return it != j.end() && it->is_string() ? it->get<std::string>() : def;
}

inline std::string lower_trim(std::string s)
{
    const auto space = [](unsigned char c) { return std::isspace(c) != 0; };
    s.erase(s.begin(), std::find_if_not(s.begin(), s.end(), space));
    s.erase(std::find_if_not(s.rbegin(), s.rend(), space).base(), s.end());
    std::transform(s.begin(), s.end(), s.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
    return s;
}

inline std::optional<bool> boolean(const nlohmann::json& v)
{
    if (v.is_boolean())
        return v.get<bool>();
    if (v.is_number())
        return v.get<double>() != 0.0;
    if (v.is_string()) {
        const std::string s = lower_trim(v.get<std::string>());
        if (s == "1" || s == "true" || s == "yes" || s == "on")
            return true;
        if (s == "0" || s == "false" || s == "no" || s == "off")
            return false;
    }
    return std::nullopt;
}

inline bool flag(const nlohmann::json& j, const char* key, bool def = false)
{
    if (!j.is_object())
        return def;
    const auto it = j.find(key);
    return it == j.end() ? def : boolean(*it).value_or(def);
}

/** The whole text as one number ("0.2", "-5"). "0.2 before" and "215,220" are not numbers. */
inline std::optional<double> whole_number(const std::string& text)
{
    const std::string s = lower_trim(text);
    if (s.empty() || !(std::isdigit(static_cast<unsigned char>(s[0])) || s[0] == '-' || s[0] == '+' || s[0] == '.')
        || s.find('x') != std::string::npos)
        return std::nullopt;
    try {
        size_t       used = 0;
        const double v    = std::stod(s, &used);
        if (used == s.size() && std::isfinite(v))
            return v;
    } catch (...) {
    }
    return std::nullopt;
}

inline std::optional<double> number(const nlohmann::json& j, const char* key)
{
    if (!j.is_object())
        return std::nullopt;
    const auto it = j.find(key);
    if (it == j.end())
        return std::nullopt;
    if (it->is_number())
        return it->get<double>();
    return it->is_string() ? whole_number(it->get<std::string>()) : std::nullopt;
}

} // namespace AssistantJson

/** At most max_bytes of s, cut at a character boundary. Half a Hangul letter
 *  makes json::dump() throw and wxString::FromUTF8 return nothing. */
inline std::string assistant_utf8_prefix(const std::string& s, size_t max_bytes)
{
    if (s.size() <= max_bytes)
        return s;
    size_t end = max_bytes;
    while (end > 0 && (static_cast<unsigned char>(s[end]) & 0xC0) == 0x80)
        --end;
    return s.substr(0, end);
}

}} // namespace Slic3r::GUI

#endif
