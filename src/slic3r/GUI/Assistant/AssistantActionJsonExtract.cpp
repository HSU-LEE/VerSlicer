#include "AssistantActionJsonExtract.hpp"
#include "AssistantJsonUtil.hpp"

#include <boost/algorithm/string.hpp>

#include <algorithm>
#include <cctype>
#include <cstdio>
#include <iterator>
#include <sstream>
#include <stdexcept>
#include <vector>

namespace Slic3r { namespace GUI {

namespace {

static bool is_hex_digit(char c)
{
    return std::isxdigit(static_cast<unsigned char>(c)) != 0;
}

static std::string utf8_from_codepoint(uint32_t cp)
{
    std::string s;
    if (cp <= 0x7F) {
        s.push_back(static_cast<char>(cp));
    } else if (cp <= 0x7FF) {
        s.push_back(static_cast<char>(0xC0 | ((cp >> 6) & 0x1F)));
        s.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
    } else if (cp <= 0xFFFF) {
        s.push_back(static_cast<char>(0xE0 | ((cp >> 12) & 0x0F)));
        s.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
        s.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
    } else if (cp <= 0x10FFFF) {
        s.push_back(static_cast<char>(0xF0 | ((cp >> 18) & 0x07)));
        s.push_back(static_cast<char>(0x80 | ((cp >> 12) & 0x3F)));
        s.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
        s.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
    }
    return s;
}

static std::string json_string_char_for_codepoint(uint32_t cp)
{
    if (cp == '"')
        return "\\\"";
    if (cp == '\\')
        return "\\\\";
    if (cp < 0x20) {
        char buf[8];
        std::snprintf(buf, sizeof(buf), "\\u%04X", cp);
        return buf;
    }
    return utf8_from_codepoint(cp);
}

/** Llama and other models emit ES6-style \\u{XXXX}; JSON requires \\uXXXX or UTF-8. */
std::string repair_json_es6_unicode_escapes(std::string text)
{
    std::string out;
    out.reserve(text.size());
    for (size_t i = 0; i < text.size(); ++i) {
        if (i + 3 < text.size() && text[i] == '\\' && text[i + 1] == 'u' && text[i + 2] == '{') {
            size_t  j  = i + 3;
            uint32_t cp = 0;
            while (j < text.size() && is_hex_digit(text[j])) {
                cp = cp * 16 + (std::isdigit(static_cast<unsigned char>(text[j]))
                                    ? static_cast<unsigned>(text[j] - '0')
                                    : static_cast<unsigned>(std::tolower(static_cast<unsigned char>(text[j])) - 'a' + 10));
                ++j;
            }
            if (j < text.size() && text[j] == '}' && j > i + 3 && cp <= 0x10FFFF) {
                out += json_string_char_for_codepoint(cp);
                i = j;
                continue;
            }
        }
        out += text[i];
    }
    return out;
}

std::string sanitize_invalid_json_escapes(std::string text)
{
    std::string out;
    out.reserve(text.size());
    bool in_str = false;
    bool esc    = false;
    for (char c : text) {
        if (esc) {
            if (in_str && c != '"' && c != '\\' && c != '/' && c != 'b' && c != 'f' && c != 'n' && c != 'r'
                && c != 't' && c != 'u') {
                if (!out.empty() && out.back() == '\\')
                    out.pop_back();
                out += c;
            } else {
                out += c;
            }
            esc = false;
            continue;
        }
        if (c == '\\' && in_str) {
            esc = true;
            out += c;
            continue;
        }
        if (c == '"')
            in_str = !in_str;
        out += c;
    }
    return out;
}

static const char* kSalvageConfigKeys[] = {
    "wall_loops", "sparse_infill_density", "sparse_infill_pattern", "brim_width", "brim_type",
    "enable_support", "enable_brim", "layer_height", "initial_layer_print_height", "outer_wall_speed",
    "sparse_infill_speed", "retraction_length", "retraction_speed", "nozzle_temperature",
    "bed_temperature", "first_layer_bed_temperature", "top_shell_layers", "bottom_shell_layers",
    "support_type", "elefant_foot_compensation", "ironing_type",
};

static nlohmann::json parse_salvaged_scalar(std::string val)
{
    boost::trim(val);
    while (!val.empty() && (val.back() == ',' || val.back() == ';'))
        val.pop_back();
    boost::trim(val);
    if (val.empty())
        return nlohmann::json();
    if (val == "true" || val == "on" || val == "yes")
        return true;
    if (val == "false" || val == "off" || val == "no")
        return false;
    bool is_num = !val.empty();
    for (size_t i = 0; i < val.size() && is_num; ++i) {
        const char c = val[i];
        if (i == 0 && (c == '+' || c == '-'))
            continue;
        if (c == '.' && val.find('.') == static_cast<int>(i))
            continue;
        if (!std::isdigit(static_cast<unsigned char>(c)))
            is_num = false;
    }
    if (is_num) {
        // "-", "." or an overlong integer pass the character check but make
        // stod/stoi throw; keep such values as text instead.
        try {
            if (val.find('.') != std::string::npos)
                return std::stod(val);
            return std::stoi(val);
        } catch (const std::exception&) {
        }
    }
    return val;
}

// Only a line that is nothing but "key: value" counts. A sentence that mentions a
// setting ("layer_height: 0.2 before, I left it") is an explanation, not a change.
static nlohmann::json salvage_options_from_text(const std::string& text)
{
    nlohmann::json     options = nlohmann::json::object();
    std::istringstream lines(text);
    for (std::string line; std::getline(lines, line);) {
        boost::trim(line);
        if (!line.empty() && (line[0] == '-' || line[0] == '*'))
            boost::trim_left(line.erase(0, 1));
        const size_t sep = line.find_first_of(":=");
        if (sep == std::string::npos)
            continue;
        std::string key = line.substr(0, sep);
        std::string val = line.substr(sep + 1);
        boost::trim_if(key, [](char c) { return std::isspace(static_cast<unsigned char>(c)) || c == '"' || c == '`'; });
        boost::trim_right_if(val, [](char c) { return std::isspace(static_cast<unsigned char>(c)) || c == ',' || c == ';'; });
        boost::trim_if(val, [](char c) { return std::isspace(static_cast<unsigned char>(c)) || c == '"' || c == '`'; });
        if (val.empty() || val.find_first_of(" \t,{}[]\"") != std::string::npos)
            continue;
        const bool known = std::any_of(std::begin(kSalvageConfigKeys), std::end(kSalvageConfigKeys),
                                       [&key](const char* k) { return key == k; });
        if (!known || options.contains(key))
            continue;
        const nlohmann::json parsed = parse_salvaged_scalar(val);
        if (!parsed.is_null())
            options[key] = parsed;
    }
    return options;
}

static std::string salvage_message_from_text(const std::string& text)
{
    std::ostringstream prose;
    bool               in_json = false;
    int                depth   = 0;
    for (size_t i = 0; i < text.size(); ++i) {
        const char c = text[i];
        if (c == '{') {
            in_json = true;
            ++depth;
            continue;
        }
        if (c == '}') {
            if (depth > 0)
                --depth;
            if (depth == 0)
                in_json = false;
            continue;
        }
        if (in_json)
            continue;
        if (c == '\n' && prose.str().empty())
            continue;
        if (!prose.str().empty() || !std::isspace(static_cast<unsigned char>(c))) {
            if (c == '\n' && !prose.str().empty())
                break;
            prose << c;
        }
    }
    std::string msg = prose.str();
    boost::trim(msg);
    if (msg.size() > 240)
        msg = assistant_utf8_prefix(msg, 240) + "…";
    return msg;
}

static bool has_actions(const nlohmann::json& root)
{
    return root.is_object() && root.contains("actions") && root["actions"].is_array() && !root["actions"].empty();
}

// A finished reply has no actions: {"message":"...","done":true,"actions":[]}.
static bool is_reply_root(const nlohmann::json& root)
{
    return root.is_object()
        && (has_actions(root) || root.contains("done") || root.contains("status")
            || (root.contains("message") && root["message"].is_string()));
}

static nlohmann::json parse_json_slice(const std::string& slice)
{
    try {
        return nlohmann::json::parse(slice);
    } catch (...) {
        return nlohmann::json::parse(repair_assistant_json_text(slice));
    }
}

static nlohmann::json try_parse_any_json_object(std::string text)
{
    text = repair_json_es6_unicode_escapes(std::move(text));
    text = sanitize_invalid_json_escapes(std::move(text));

    nlohmann::json reply; // first object without actions
    size_t search_from = 0;
    while (search_from < text.size()) {
        const size_t brace = text.find('{', search_from);
        if (brace == std::string::npos)
            break;

        bool in_str = false;
        bool esc    = false;
        int  depth  = 0;
        size_t end  = std::string::npos;
        for (size_t i = brace; i < text.size(); ++i) {
            const char c = text[i];
            if (esc) {
                esc = false;
                continue;
            }
            if (c == '\\' && in_str) {
                esc = true;
                continue;
            }
            if (c == '"')
                in_str = !in_str;
            if (in_str)
                continue;
            if (c == '{')
                ++depth;
            else if (c == '}') {
                --depth;
                if (depth == 0) {
                    end = i + 1;
                    break;
                }
            }
        }

        if (end == std::string::npos)
            break;

        try {
            nlohmann::json root = parse_json_slice(text.substr(brace, end - brace));
            if (has_actions(root))
                return root;
            if (reply.is_null() && is_reply_root(root))
                reply = std::move(root);
        } catch (...) {
            // Expected: the scanner probes successive {...} slices and most are
            // not valid JSON. Silence is intentional; the caller reports when no
            // slice parses at all.
        }

        search_from = end;
    }

    return reply;
}

// The text inside the first code fence, or all of it.
static std::string without_fence(const std::string& assistant_text)
{
    std::string text = assistant_text;
    boost::trim(text);
    const std::string fence = "```json";
    const auto pos          = text.find(fence);
    if (pos != std::string::npos) {
        const auto start = pos + fence.size();
        const auto end   = text.find("```", start);
        if (end != std::string::npos)
            text = text.substr(start, end - start);
    } else {
        const auto p2 = text.find("```");
        if (p2 != std::string::npos) {
            const auto start = text.find('\n', p2);
            const auto end   = text.find("```", start == std::string::npos ? p2 + 3 : start);
            if (start != std::string::npos && end != std::string::npos)
                text = text.substr(start + 1, end - start - 1);
        }
    }
    boost::trim(text);
    if (text.empty())
        throw std::runtime_error("Empty assistant response");
    return text;
}

} // namespace

nlohmann::json try_salvage_assistant_action_json(const std::string& assistant_text)
{
    const nlohmann::json options = salvage_options_from_text(assistant_text);
    if (options.empty())
        return nlohmann::json();

    nlohmann::json root = nlohmann::json::object();
    std::string    msg  = salvage_message_from_text(assistant_text);
    if (msg.empty())
        msg = "Applying recovered settings from the assistant reply.";
    root["message"]   = msg;
    root["recovered"] = true; // read from plain text, not from a JSON reply
    root["actions"] = nlohmann::json::array({
        nlohmann::json{{"type", "set_config"}, {"preset", "print"}, {"options", options}},
    });
    return root;
}

std::string repair_assistant_json_text(std::string text)
{
    text = repair_json_es6_unicode_escapes(std::move(text));
    boost::trim(text);
    const auto brace = text.find('{');
    if (brace == std::string::npos)
        return text;

    // Drop commas before a closing bracket and add the brackets that are missing,
    // in the right order and never inside a string.
    std::string out;
    out.reserve(text.size() + 8);
    std::string open; // stack of the closers still needed
    bool        in_str = false;
    bool        esc    = false;
    const auto  drop_trailing_comma = [&out]() {
        const size_t last = out.find_last_not_of(" \t\r\n");
        if (last != std::string::npos && out[last] == ',')
            out.erase(last, 1);
    };
    for (size_t i = brace; i < text.size(); ++i) {
        const char c = text[i];
        if (in_str) {
            if (esc)
                esc = false;
            else if (c == '\\')
                esc = true;
            else if (c == '"')
                in_str = false;
            out += c;
            continue;
        }
        if (c == '"') {
            in_str = true;
        } else if (c == '{' || c == '[') {
            open += c == '{' ? '}' : ']';
        } else if (c == '}' || c == ']') {
            drop_trailing_comma();
            while (!open.empty() && open.back() != c) {
                if (open.find(c) == std::string::npos)
                    break;
                out += open.back();
                open.pop_back();
            }
            if (open.empty() || open.back() != c)
                continue; // closes nothing
            open.pop_back();
        }
        out += c;
        if (open.empty() && c == '}')
            return text.substr(0, brace) + out + text.substr(i + 1);
    }
    if (in_str) {
        if (esc)
            out.pop_back();
        out += '"';
    }
    drop_trailing_comma();
    while (!open.empty()) {
        out += open.back();
        open.pop_back();
    }
    return text.substr(0, brace) + out;
}

nlohmann::json extract_assistant_action_json(const std::string& assistant_text)
{
    if (auto root = try_parse_any_json_object(without_fence(assistant_text)); !root.is_null())
        return root;

    if (auto salvaged = try_salvage_assistant_action_json(assistant_text); !salvaged.empty())
        return salvaged;

    throw std::runtime_error("No balanced JSON object found in assistant response");
}

nlohmann::json extract_assistant_action_json_with_repair(const std::string& assistant_text)
{
    const std::string text = without_fence(assistant_text);
    if (auto root = try_parse_any_json_object(text); !root.is_null())
        return root;

    const auto brace = text.find('{');
    if (brace != std::string::npos) {
        try {
            nlohmann::json root =
                nlohmann::json::parse(sanitize_invalid_json_escapes(repair_assistant_json_text(text.substr(brace))));
            if (is_reply_root(root) || root.contains("candidate_keys"))
                return root;
        } catch (const std::exception&) {
        }
    }
    return extract_assistant_action_json(assistant_text); // salvages, or throws with the reason
}

bool assistant_reply_is_done(const nlohmann::json& root)
{
    const std::string status = AssistantJson::lower_trim(AssistantJson::str(root, "status"));
    return AssistantJson::flag(root, "done") || status == "complete" || status == "completed" || status == "done";
}

AssistantReplyKind assistant_classify_reply(const nlohmann::json& root, bool has_actions, bool tools_ran, bool nudged)
{
    if (has_actions)
        return AssistantReplyKind::Actions;
    // Plain prose after looking at the plate is an answer. Before that, ask once
    // whether a tool is needed; never push a finished reply back to the model.
    if (assistant_reply_is_done(root) || tools_ran || nudged)
        return AssistantReplyKind::FinalAnswer;
    return AssistantReplyKind::AskOnce;
}

}} // namespace
