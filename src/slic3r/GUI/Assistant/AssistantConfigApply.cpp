#include "AssistantConfigApply.hpp"

#include "AssistantJsonUtil.hpp"
#include "AssistantSettingRegistry.hpp"

#include "libslic3r/PrintConfig.hpp"

#include <boost/algorithm/string.hpp>
#include <boost/log/trivial.hpp>

#include <cmath>
#include <sstream>

namespace Slic3r { namespace GUI {

namespace {

/** Default support mode for assistant-applied settings (Bambu tree supports). */
constexpr const char* kDefaultSupportType = "tree(auto)";

std::string squeezed(std::string v)
{
    boost::algorithm::to_lower(v);
    boost::algorithm::trim(v);
    boost::algorithm::replace_all(v, " ", "");
    return v;
}

bool contains_ci(const nlohmann::json& options, const char* key, const char* needle)
{
    return boost::icontains(AssistantJson::str(options, key), needle);
}

/** Maps enable_brim / boolean "brim" to brim_width + brim_type before apply. */
void expand_brim_options(nlohmann::json& options)
{
    if (options.contains("brim")) {
        const nlohmann::json brim = options["brim"];
        options.erase("brim");
        const auto width = AssistantJson::number({{"v", brim}}, "v");
        if (width && *width > 1.0)
            options["brim_width"] = *width;
        else if (!options.contains("enable_brim"))
            options["enable_brim"] = AssistantJson::boolean(brim).value_or(true);
    }

    std::string type = squeezed(AssistantJson::str(options, "brim_type"));
    boost::algorithm::replace_all(type, "-", "_");
    const bool auto_type = type == "auto" || type == "auto_brim" || type == "autobrim";
    const auto width     = AssistantJson::number(options, "brim_width");

    if (options.contains("enable_brim")) {
        const bool on = AssistantJson::boolean(options["enable_brim"]).value_or(true);
        options.erase("enable_brim");
        if (!on) {
            options["brim_width"] = 0.0;
            // auto_brim ignores the width, so width 0 alone leaves the brim on.
            options["brim_type"] = "no_brim";
            return;
        }
        if (!width || *width <= 0.0)
            options["brim_width"] = 5.0;
        // Explicit "turn on brim" → outer brim, not auto_brim (width-only auto mode).
        if (type.empty() || auto_type || type == "no_brim")
            options["brim_type"] = "outer_only";
        return;
    }
    if (!width)
        return;
    if (*width > 0.0 && (type.empty() || auto_type))
        options["brim_type"] = "outer_only";
    else if (*width <= 0.0 && type.empty())
        options["brim_type"] = "no_brim";
}

std::string support_type_value(const std::string& raw)
{
    const std::string v = squeezed(raw);
    if (v == "auto" || v == "tree" || v == "treeauto" || v == "hybrid(auto)" || v == "hybridauto")
        return kDefaultSupportType;
    if (v == "normal" || v == "normalauto" || v == "grid")
        return "normal(auto)";
    if (v == "manual" || v == "normalmanual")
        return "normal(manual)";
    if (v == "treemanual")
        return "tree(manual)";
    return v;
}

void expand_support_options(nlohmann::json& options)
{
    if (options.contains("enable_support") && !AssistantJson::flag(options, "enable_support", true)) {
        options.erase("support_type");
        return;
    }

    if (contains_ci(options, "support_type", "hybrid") || contains_ci(options, "support_style", "hybrid")) {
        // Tree Hybrid is a support style, not a support_type enum value.
        options["enable_support"] = true;
        options["support_style"]  = "tree_hybrid";
        if (!options.contains("support_type") || contains_ci(options, "support_type", "hybrid"))
            options["support_type"] = kDefaultSupportType;
    }
    if (options.contains("support_type") && options["support_type"].is_string())
        options["support_type"] = support_type_value(options["support_type"].get<std::string>());

    // Turning support on without a type uses tree(auto). Do not overwrite a type already chosen.
    if (AssistantJson::flag(options, "enable_support") && !options.contains("support_type"))
        options["support_type"] = kDefaultSupportType;
}

std::string infill_pattern_value(std::string v)
{
    v = squeezed(std::move(v));
    // common separators / spacing
    boost::algorithm::replace_all(v, "_", "");
    boost::algorithm::replace_all(v, "-", "");

    // Aliases produced by LLMs / users.
    if (v == "hatching" || v == "hatch" || v == "crosshatching")
        return "crosshatch";
    if (v == "rectilineargrid")
        return "rectilinear";

    // Restore the few with dashes.
    if (v == "trihexagon")
        return "tri-hexagon";
    if (v == "lateralhoneycomb")
        return "lateral-honeycomb";
    if (v == "laterallattice")
        return "lateral-lattice";
    return v;
}

std::string brim_type_value(std::string v)
{
    v = squeezed(std::move(v));
    boost::algorithm::replace_all(v, "-", "_");

    if (v == "outer" || v == "outeronly" || v == "outerbrim" || v == "outer_brim")
        return "outer_only";
    if (v == "inner" || v == "inneronly")
        return "inner_only";
    if (v == "auto" || v == "autobrim")
        return "auto_brim";
    if (v == "ears" || v == "mouseear" || v == "brimears")
        return "brim_ears";
    if (v == "no" || v == "nobrim" || v == "off" || v == "none" || v == "0" || v == "false")
        return "no_brim";
    if (v == "outerandinner" || v == "both")
        return "outer_and_inner";
    return v;
}

std::string json_scalar_text(const nlohmann::json& v)
{
    if (v.is_string())
        return v.get<std::string>();
    if (v.is_boolean())
        return v.get<bool>() ? "1" : "0";
    if (v.is_number_integer())
        return std::to_string(v.get<long long>());
    if (v.is_number_float()) {
        std::ostringstream oss;
        oss << v.get<double>();
        return oss.str();
    }
    return v.dump();
}

bool is_numeric(ConfigOptionType t)
{
    switch (t) {
    case coInt: case coInts: case coFloat: case coFloats: case coPercent: case coPercents:
    case coFloatOrPercent: case coFloatsOrPercents:
        return true;
    default:
        return false;
    }
}

bool is_vector(ConfigOptionType t) { return (static_cast<int>(t) & static_cast<int>(coVectorType)) != 0; }

/** "1,000" or "12,345.6": a comma every three digits. */
bool has_thousands_separators(const std::string& v)
{
    const size_t first = v.find(',');
    if (first == std::string::npos || first == 0 || first > 3)
        return false;
    const std::string whole = v.substr(0, v.find('.'));
    size_t digits = 0;
    for (size_t i = 0; i < whole.size(); ++i) {
        if (whole[i] == ',') {
            if (i != first && digits != 3)
                return false;
            digits = 0;
        } else if (std::isdigit(static_cast<unsigned char>(whole[i]))) {
            ++digits;
        } else {
            return false;
        }
    }
    return digits == 3;
}

/** One number, with the units people type removed. */
bool number_text(const ConfigOptionDef& def, std::string v, std::string& out, std::string& error)
{
    boost::algorithm::trim(v);
    if (boost::iequals(v, "nil") && def.nullable) {
        out = "nil";
        return true;
    }
    for (const char* unit : {"mm/s²", "mm/s2", "mm³/s", "mm3/s", "mm/s", "mm", "°c", "℃", "°"}) {
        if (boost::iends_with(v, unit)) {
            v.resize(v.size() - std::string(unit).size());
            boost::algorithm::trim(v);
            break;
        }
    }
    const bool temperature = def.sidetext.find("\u2103") != std::string::npos || def.opt_key.find("temp") != std::string::npos;
    if (temperature && boost::iends_with(v, "c"))
        v.pop_back();
    const bool percent = !v.empty() && v.back() == '%';
    if (percent)
        v.pop_back();
    const auto n = AssistantJson::whole_number(v);
    if (!n) {
        error = "'" + v + "' is not a number";
        return false;
    }
    const bool percent_option = def.type == coPercent || def.type == coPercents;
    const bool either_option  = def.type == coFloatOrPercent || def.type == coFloatsOrPercents;
    if (percent && !percent_option && !either_option && def.sidetext.find('%') == std::string::npos) {
        error = "a percent is not accepted here";
        return false;
    }
    if ((*n < def.min || *n > def.max) && !(percent && either_option)) {
        std::ostringstream oss;
        oss << v << " is out of range";
        if (def.min > -1e30f)
            oss << ", minimum " << def.min;
        if (def.max < 1e30f)
            oss << ", maximum " << def.max;
        error = oss.str();
        return false;
    }
    boost::algorithm::trim(v);
    out = def.type == coInt || def.type == coInts ? std::to_string(std::lround(*n)) : v;
    if (percent_option || (percent && either_option))
        out += "%";
    return true;
}

bool enum_text(const ConfigOptionDef& def, const std::string& raw, std::string& out, std::string& error)
{
    std::string v = boost::algorithm::trim_copy(raw);
    if (def.enum_values.empty()) {
        out = v;
        return true;
    }
    const auto known = [&def](const std::string& s) -> const std::string* {
        for (const std::string& e : def.enum_values)
            if (boost::iequals(e, s))
                return &e;
        return nullptr;
    };
    std::vector<std::string> tries{v};
    if (def.opt_key == "sparse_infill_pattern")
        tries.push_back(infill_pattern_value(v));
    if (def.opt_key == "brim_type")
        tries.push_back(brim_type_value(v));
    if (def.opt_key == "support_type")
        tries.push_back(support_type_value(v));
    for (size_t i = 0; i < def.enum_labels.size() && i < def.enum_values.size(); ++i)
        if (boost::iequals(def.enum_labels[i], v))
            tries.push_back(def.enum_values[i]);
    for (const std::string& t : tries)
        if (const std::string* hit = known(t)) {
            out = *hit;
            return true;
        }
    error = "'" + v + "' is not one of:";
    for (size_t i = 0; i < def.enum_values.size() && i < 40; ++i)
        error += (i ? ", " : " ") + def.enum_values[i];
    return false;
}

bool element_text(const ConfigOptionDef& def, const std::string& raw, std::string& out, std::string& error)
{
    if (is_numeric(def.type))
        return number_text(def, raw, out, error);
    if (def.type == coBool || def.type == coBools) {
        if (def.nullable && boost::iequals(boost::algorithm::trim_copy(raw), "nil")) {
            out = "nil";
            return true;
        }
        const auto b = AssistantJson::boolean(raw);
        if (!b) {
            error = "'" + raw + "' is not true or false";
            return false;
        }
        out = *b ? "1" : "0";
        return true;
    }
    if (def.type == coEnum || def.type == coEnums)
        return enum_text(def, raw, out, error);
    out = raw;
    return true;
}

/** A vector option keeps one entry per nozzle variant (and per filament in a full
 *  config). One value goes to every entry; a shorter list would shift the rest. */
bool fit_to_entries(const ConfigOption* current, std::string& text, std::string& error)
{
    const auto* vec = dynamic_cast<const ConfigOptionVectorBase*>(current);
    if (!vec || current->type() == coStrings || vec->size() == 0)
        return true;
    const size_t have = vec->size();
    const size_t got  = 1 + static_cast<size_t>(std::count(text.begin(), text.end(), ','));
    if (got == have)
        return true;
    if (got == 1) {
        const std::string one = text;
        for (size_t i = 1; i < have; ++i)
            text += "," + one;
        return true;
    }
    error = "expected one value" + (have > 1 ? " or " + std::to_string(have) + " values" : std::string())
        + ", got a list of " + std::to_string(got) + ". Set one filament at a time with filament_index.";
    return false;
}

/** Tree-only styles are invalid with normal supports. */
void reset_tree_style(DynamicPrintConfig& cfg, AssistantConfigApply::Result& out)
{
    if (!cfg.has("support_type") || !cfg.has("support_style"))
        return;
    const std::string style = cfg.opt_serialize("support_style");
    if (cfg.opt_serialize("support_type").rfind("normal", 0) != 0 || (style.rfind("tree", 0) != 0 && style != "organic"))
        return;
    ConfigSubstitutionContext ctxt{ForwardCompatibilitySubstitutionRule::Disable};
    if (cfg.set_deserialize_nothrow("support_style", "default", ctxt, false)) {
        ++out.changed;
        out.applied_kvs.push_back("support_style=default");
    }
}

} // namespace

std::string AssistantConfigApply::normalize_key(std::string key)
{
    boost::algorithm::trim(key);
    boost::algorithm::to_lower(key);
    if (key == "support_material" || key == "support")
        return "enable_support";
    if (key == "brim_enable" || key == "brim_on")
        return "enable_brim";
    if (key == "brim")
        return "brim_width";
    // The printer preset's retraction is overridden by the filament's, so the
    // filament setting is the one that takes effect.
    if (key == "retraction_length" || key == "retraction_speed")
        return "filament_" + key;
    return key;
}

void AssistantConfigApply::coalesce_options(nlohmann::json& action)
{
    if (!action.is_object() || AssistantJson::str(action, "type") != "set_config")
        return;
    for (const char* alias : {"values", "settings", "params"}) {
        if (!action.contains(alias) || !action[alias].is_object() || action[alias].empty())
            continue;
        if (!action.contains("options") || !action["options"].is_object())
            action["options"] = nlohmann::json::object();
        for (auto it = action[alias].begin(); it != action[alias].end(); ++it)
            if (!action["options"].contains(it.key()))
                action["options"][it.key()] = it.value();
        action.erase(alias);
    }
    if (action.contains("options") && action["options"].is_object() && action["options"].empty())
        action.erase("options");
}

void AssistantConfigApply::normalize_options(nlohmann::json& options)
{
    if (!options.is_object())
        return;
    nlohmann::json renamed = nlohmann::json::object();
    for (auto it = options.begin(); it != options.end(); ++it) {
        if (it.value().is_null())
            continue;
        const std::string raw = AssistantJson::lower_trim(it.key());
        // "brim" can be on/off or a width; expand_brim_options reads it.
        const std::string key = raw == "brim" ? raw : normalize_key(raw);
        if (!renamed.contains(key))
            renamed[key] = it.value();
    }
    options = std::move(renamed);
    expand_brim_options(options);
    expand_support_options(options);
}

bool AssistantConfigApply::value_text(const std::string& key, const nlohmann::json& value, std::string& text,
                                      std::string& error)
{
    const ConfigOptionDef* def = print_config_def.get(key);
    if (!def) {
        error = "unknown option";
        return false;
    }
    if (def->type == coString || def->type == coStrings) {
        text = json_scalar_text(value);
        return true;
    }

    std::vector<std::string> parts;
    if (value.is_array()) {
        for (const auto& v : value)
            parts.push_back(json_scalar_text(v));
    } else {
        const std::string whole = json_scalar_text(value);
        if (whole.find(',') == std::string::npos)
            parts.push_back(whole);
        else if (!is_vector(def->type) && is_numeric(def->type) && has_thousands_separators(boost::algorithm::trim_copy(whole)))
            parts.push_back(boost::algorithm::erase_all_copy(whole, ","));
        else
            boost::algorithm::split(parts, whole, [](char c) { return c == ','; });
    }
    if (parts.empty()) {
        error = "empty list";
        return false;
    }
    if (parts.size() > 1 && !is_vector(def->type)) {
        error = "takes one value, got a list (write decimals with a point)";
        return false;
    }

    text.clear();
    for (size_t i = 0; i < parts.size(); ++i) {
        std::string one;
        if (!element_text(*def, parts[i], one, error))
            return false;
        text += (i ? "," : "") + one;
    }
    return true;
}

AssistantConfigApply::Result AssistantConfigApply::apply(DynamicPrintConfig& cfg, const nlohmann::json& action,
                                                         bool skip_unchanged)
{
    Result out;
    if (!action.contains("options") || !action["options"].is_object()) {
        out.errors = "set_config: missing options object";
        return out;
    }

    const std::string preset  = AssistantJson::str(action, "preset", "print");
    nlohmann::json    options = action["options"];
    normalize_options(options);

    DynamicPrintConfig        trial = cfg;
    ConfigSubstitutionContext ctxt{ForwardCompatibilitySubstitutionRule::Disable};

    auto note_error = [&out](const std::string& msg) {
        if (!out.errors.empty())
            out.errors += "; ";
        out.errors += msg;
    };

    // Resilient batch apply: a single bad key (blocked / unknown / unparsable)
    // must NOT discard the other valid changes. We skip the offending key,
    // record why, and commit everything that deserialized cleanly. This is what
    // keeps a hands-free "infill 20%, brim on" request working even when the LLM
    // slips in one stray option.
    for (auto it = options.begin(); it != options.end(); ++it) {
        ++out.attempted;
        const std::string& key = it.key();
        if (!AssistantSettingRegistry::is_allowed_key(key, preset)) {
            note_error("blocked key for preset " + preset + ": " + key);
            continue;
        }
        if (!trial.has(key)) {
            note_error("unknown option: " + key);
            continue;
        }

        std::string text, why;
        if (!value_text(key, it.value(), text, why) || !fit_to_entries(trial.option(key), text, why)) {
            note_error(key + ": " + why);
            continue;
        }
        DynamicPrintConfig next = trial;
        if (!next.set_deserialize_nothrow(key, text, ctxt, false)) {
            note_error("failed: " + key + " = " + text);
            continue;
        }

        if (skip_unchanged) {
            try {
                if (cfg.opt_serialize(key) == next.opt_serialize(key))
                    continue;
            } catch (...) {
                BOOST_LOG_TRIVIAL(warning) << "Assistant: opt_serialize failed comparing key " << key;
            }
        }

        trial = std::move(next);
        ++out.changed;
        std::string stored = text;
        try {
            stored = trial.opt_serialize(key);
        } catch (...) {
            BOOST_LOG_TRIVIAL(warning) << "Assistant: opt_serialize failed for key " << key;
        }
        out.applied_kvs.push_back(key + "=" + stored);
    }
    if (options.contains("support_type") && !options.contains("support_style"))
        reset_tree_style(trial, out);

    cfg = std::move(trial);
    // ok when we changed something, or when there was simply nothing to change
    // (all no-ops). It's only a hard failure if every requested key errored out.
    out.ok = out.changed > 0 || out.errors.empty();
    return out;
}

std::vector<std::string> AssistantConfigApply::mismatches(const DynamicPrintConfig& cfg, const nlohmann::json& action)
{
    std::vector<std::string> out;
    if (!action.is_object() || AssistantJson::str(action, "type") != "set_config")
        return out;
    nlohmann::json work = action;
    coalesce_options(work);
    if (!work.contains("options") || !work["options"].is_object())
        return out;

    DynamicPrintConfig expected = cfg;
    const Result       missing  = apply(expected, work, /*skip_unchanged*/ true);
    for (const std::string& kv : missing.applied_kvs) {
        const auto        eq  = kv.find('=');
        const std::string key = kv.substr(0, eq);
        out.push_back(key + " (expected " + kv.substr(eq + 1) + ", got " + cfg.opt_serialize(key) + ")");
    }
    return out;
}

}} // namespace Slic3r::GUI
