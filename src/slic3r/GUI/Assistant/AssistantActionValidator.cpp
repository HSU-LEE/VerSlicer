#include "AssistantActionValidator.hpp"
#include "AssistantActionExecutor.hpp"
#include "AssistantActionRegistry.hpp"
#include "AssistantConfigApply.hpp"
#include "AssistantIntentContext.hpp"
#include "AssistantJsonUtil.hpp"
#include "AssistantPresetPick.hpp"
#include "AssistantPurposeProfiles.hpp"
#include "AssistantSettingRegistry.hpp"
#include "AssistantSettingCatalogBuilder.hpp"
#include "AssistantTelemetry.hpp"
#include "../MakerWorld/MakerWorldUrl.hpp"
#include "../GUI_App.hpp"

#include <boost/algorithm/string.hpp>
#include <cmath>
#include <cstdlib>
#include <optional>
#include <unordered_set>

namespace Slic3r { namespace GUI {

namespace {

double clamp_double(double v, double lo, double hi)
{
    return std::max(lo, std::min(hi, v));
}

double normalize_degrees(double deg)
{
    while (deg > 360.0)
        deg -= 360.0;
    while (deg < -360.0)
        deg += 360.0;
    return deg;
}

bool contains_ci(const std::string& hay, const char* needle)
{
    return boost::ifind_first(hay, needle);
}

bool is_blocked_action_type(const std::string& type)
{
    return AssistantActionRegistry::is_blocked_type(type);
}

bool is_allowed_action_type(const std::string& type)
{
    return AssistantActionRegistry::is_allowed_type(AssistantActionValidator::canonical_action_type(type));
}

void warn(AssistantActionSanitizeResult& out, std::string msg)
{
    out.warnings.push_back(std::move(msg));
}

void block_action(AssistantActionSanitizeResult& out, const std::string& reason)
{
    ++out.blocked_count;
    warn(out, reason);
}

/** Smallest nozzle of the current printer and its layer limits. */
AssistantPurposeProfiles::NozzleLimits current_nozzle_limits()
{
    AssistantPurposeProfiles::NozzleLimits out;
    auto* bundle = wxGetApp().preset_bundle;
    if (!bundle)
        return out;
    const DynamicPrintConfig& cfg = bundle->printers.get_edited_preset().config;
    const auto smallest = [&cfg](const char* key) {
        const auto* opt = cfg.option<ConfigOptionFloats>(key);
        double      v   = 0.0;
        if (opt)
            for (double d : opt->values)
                if (d > 0.0 && (v == 0.0 || d < v))
                    v = d;
        return v;
    };
    out.diameter  = smallest("nozzle_diameter");
    out.min_layer = smallest("min_layer_height");
    out.max_layer = smallest("max_layer_height");
    return out;
}

/** One action per preset: {"layer_height", "nozzle_temperature"} are a print and a filament setting. */
std::vector<nlohmann::json> split_by_preset(const nlohmann::json& action)
{
    if (!action.contains("options") || !action["options"].is_object())
        return {action};
    const std::string given = AssistantJson::str(action, "preset", "print");
    std::vector<nlohmann::json> out;
    for (const char* preset : {"print", "filament", "printer"}) {
        nlohmann::json options = nlohmann::json::object();
        for (auto it = action["options"].begin(); it != action["options"].end(); ++it) {
            const std::string key   = AssistantConfigApply::normalize_key(it.key());
            const std::string scope = AssistantSettingRegistry::is_virtual_key(key) ? "print" : AssistantSettingRegistry::scope_for_key(key);
            // An unknown key stays with the preset it was sent for and is reported there.
            if ((scope.empty() ? given : scope) == preset)
                options[it.key()] = it.value();
        }
        if (options.empty())
            continue;
        nlohmann::json one = action;
        one["preset"]      = preset;
        one["options"]     = std::move(options);
        out.push_back(std::move(one));
    }
    return out.empty() ? std::vector<nlohmann::json>{action} : out;
}

bool sanitize_set_config(nlohmann::json& action, AssistantActionSanitizeResult& out)
{
    if (!action.contains("options") || !action["options"].is_object()) {
        block_action(out, "set_config: missing options object");
        return false;
    }

    const std::string preset = AssistantJson::str(action, "preset", "print");
    if (preset != "filament") {
        action.erase("filament_index");
    } else if (const auto index = AssistantJson::number(action, "filament_index")) {
        const int slots = wxGetApp().preset_bundle ? static_cast<int>(wxGetApp().preset_bundle->filament_presets.size()) : 0;
        if (*index < 0 || *index >= slots) {
            block_action(out, "set_config: filament_index must be 0 to " + std::to_string(slots - 1));
            return false;
        }
        action["filament_index"] = static_cast<int>(*index);
    } else {
        action.erase("filament_index"); // the filament open for editing
    }

    AssistantConfigApply::normalize_options(action["options"]);
    const AssistantPurposeProfiles::NozzleLimits nozzle = current_nozzle_limits();
    AssistantPurposeProfiles::fit_to_nozzle(action, nozzle);

    nlohmann::json filtered = nlohmann::json::object();
    for (auto it = action["options"].begin(); it != action["options"].end(); ++it) {
        const std::string& key = it.key();
        if (AssistantSettingCatalogBuilder::is_restricted_key(key)) {
            block_action(out, "Blocked restricted config key: " + key);
            AssistantTelemetry::action_blocked("set_config", "tier3:" + key);
            continue;
        }
        if (!AssistantSettingRegistry::is_allowed_key(key, preset)) {
            block_action(out, "Unknown setting for preset " + preset + ": " + key + ". Look it up with find_setting.");
            AssistantTelemetry::action_blocked("set_config", "preset_scope:" + key);
            continue;
        }

        nlohmann::json value = it.value();
        if (!value.is_number() && !value.is_boolean()) {
            std::string text, why;
            if (!AssistantConfigApply::value_text(key, value, text, why)) {
                block_action(out, key + ": " + why);
                AssistantTelemetry::action_blocked("set_config", "value:" + key);
                continue;
            }
            value = text;
        }
        if (AssistantSettingRegistry::clamp_json_value(key, value))
            warn(out, key + " was limited to the allowed range: " + value.dump());
        if (nozzle.diameter > 0.0 && (key == "layer_height" || key == "initial_layer_print_height")) {
            const double top    = key == "layer_height" ? AssistantPurposeProfiles::fit_layer_height(1e3, nozzle) : nozzle.diameter;
            const auto   height = AssistantJson::number({{"v", value}}, "v");
            if (height && *height > top + 1e-6) {
                value = top;
                warn(out, key + " was limited to " + value.dump() + " mm: the most this printer's nozzle can print");
            }
        }
        filtered[key] = value;
    }

    if (filtered.empty()) {
        block_action(out, "set_config: no allowed options after filtering");
        return false;
    }

    action["options"] = filtered;

    const AssistantSetConfigDryRunResult dry = AssistantActionExecutor::dry_run_set_config(action);
    if (!dry.ok) {
        block_action(out, "set_config dry-run failed: " + dry.errors);
        AssistantTelemetry::action_blocked("set_config", "dry_run");
        return false;
    }
    if (!dry.errors.empty())
        warn(out, "set_config: " + dry.errors);

    return true;
}

bool sanitize_transform(nlohmann::json& action, const std::string& type, AssistantActionSanitizeResult& out)
{
    if (type == "translate") {
        for (const char* axis : {"x", "y", "z", "dx", "dy", "dz"}) {
            if (const auto given = AssistantJson::number(action, axis)) {
                const double v = clamp_double(*given, -500.0, 500.0);
                if (v != *given)
                    warn(out, "translate axis clamped to ±500 mm");
                action[axis] = v;
            } else {
                action.erase(axis);
            }
        }
        return true;
    }
    if (type == "rotate") {
        for (const char* axis : {"x", "y", "z"}) {
            if (const auto v = AssistantJson::number(action, axis))
                action[axis] = normalize_degrees(*v);
            else
                action.erase(axis);
        }
        const auto turned = [&action](const char* axis) {
            return std::abs(AssistantJson::number(action, axis).value_or(0.0)) >= 0.01;
        };
        if (!turned("x") && !turned("y") && !turned("z")) {
            for (const char* key : {"angle", "degrees", "yaw", "rotation"}) {
                if (const auto v = AssistantJson::number(action, key)) {
                    action["z"] = normalize_degrees(*v);
                    break;
                }
            }
        }
        return true;
    }
    if (type == "scale") {
        auto read_num = [](const nlohmann::json& j, const char* key) -> std::optional<double> {
            std::string s = AssistantJson::str(j, key);
            if (!s.empty() && s.back() == '%')
                if (const auto v = AssistantJson::whole_number(s.substr(0, s.size() - 1)))
                    return *v / 100.0;
            return AssistantJson::number(j, key);
        };
        if (!read_num(action, "factor")) {
            if (const auto percent = AssistantJson::number(action, "percent"))
                action["factor"] = *percent / 100.0;
            else if (const auto percent = AssistantJson::number(action, "percentage"))
                action["factor"] = *percent / 100.0;
        }
        for (const char* key : {"factor", "x", "y", "z"}) {
            const auto parsed = read_num(action, key);
            if (!parsed) {
                action.erase(key);
                continue;
            }
            double v = *parsed;
            if (v <= 0.0) {
                block_action(out, "scale factor must be positive");
                return false;
            }
            if (v > 20.0)
                v /= 100.0;
            action[key] = clamp_double(v, 0.05, 20.0);
        }
        return true;
    }
    return false;
}

bool sanitize_select_preset(nlohmann::json& action, AssistantActionSanitizeResult& out)
{
    const std::string name = AssistantJson::str(action, "name");
    if (name.empty() || !wxGetApp().preset_bundle) {
        block_action(out, "select_preset: missing name");
        return false;
    }
    const AssistantPresetPick pick = pick_assistant_preset(*wxGetApp().preset_bundle, AssistantJson::str(action, "preset", "print"),
                                                           name, AssistantJson::number(action, "filament_index"));
    if (pick.name.empty()) {
        block_action(out, pick.error);
        return false;
    }
    action["name"] = pick.name;
    return true;
}

bool sanitize_menu_item(const nlohmann::json& action, const std::string& user, AssistantActionSanitizeResult& out)
{
    const std::string menu = AssistantJson::str(action, "menu");
    const std::string item = AssistantJson::str(action, "item");
    if (menu.empty() || item.empty())
        return false;

    if (contains_ci(item, "g-code") || contains_ci(item, "gcode")) {
        block_action(out, "Blocked G-code export via menu");
        return false;
    }
    if (contains_ci(item, "quit") || contains_ci(item, "exit")) {
        block_action(out, "Blocked application exit");
        return false;
    }

    (void) user;
    (void) menu;
    return true;
}

bool sanitize_one_action(nlohmann::json& action, const std::string& user, AssistantActionSanitizeResult& out)
{
    if (!action.is_object() || !action.contains("type") || !action["type"].is_string())
        return false;

    std::string type = action["type"].get<std::string>();
    type               = AssistantActionValidator::canonical_action_type(type);
    action["type"]     = type;
    if (is_blocked_action_type(type) || !is_allowed_action_type(type)) {
        block_action(out, "Blocked disallowed action: " + type);
        return false;
    }

    if (type == "menu_item" && !sanitize_menu_item(action, user, out))
        return false;
    if (type == "set_config" && !sanitize_set_config(action, out))
        return false;
    if ((type == "translate" || type == "rotate" || type == "scale") && !sanitize_transform(action, type, out))
        return false;
    if (type == "select_preset" && !sanitize_select_preset(action, out))
        return false;
    if (type == "mirror_mesh") {
        const std::string axis = AssistantJson::str(action, "axis", "x");
        if (axis != "x" && axis != "y" && axis != "z" && axis != "X" && axis != "Y" && axis != "Z") {
            block_action(out, "mirror_mesh: axis must be x, y, or z");
            return false;
        }
    }

    if (type == "ui_select_tab") {
        static const std::unordered_set<std::string> tabs = {
            "prepare", "editor", "3d", "preview", "monitor", "smart_print", "home",
        };
        const std::string tab = AssistantJson::str(action, "tab");
        if (tabs.find(tab) == tabs.end()) {
            block_action(out, "Blocked unknown tab: " + tab);
            return false;
        }
    }

    if (type == "slice") {
        const std::string scope = AssistantJson::str(action, "scope", "plate");
        if (scope != "plate" && scope != "all") {
            action["scope"] = "plate";
            warn(out, "slice scope normalized to plate");
        }
    }

    if (type == "makerworld_search") {
        if (!action.contains("query") || !action["query"].is_string() || action["query"].get<std::string>().empty()) {
            block_action(out, "makerworld_search: missing query");
            return false;
        }
        return true;
    }

    if (type == "makerworld_find_and_print") {
        if (!action.contains("query") || !action["query"].is_string() || action["query"].get<std::string>().empty()) {
            block_action(out, "makerworld_find_and_print: missing query");
            return false;
        }
        return true;
    }

    if (type == "import_makerworld") {
        const bool has_id = action.contains("design_id") && action["design_id"].is_string()
            && !action["design_id"].get<std::string>().empty();
        const bool has_url = action.contains("url") && action["url"].is_string()
            && !action["url"].get<std::string>().empty();
        if (!has_id && !has_url) {
            block_action(out, "import_makerworld: need design_id or url");
            return false;
        }
        if (has_url && !is_makerworld_host_url(action["url"].get<std::string>())) {
            std::string u = action["url"].get<std::string>();
            if (u.find(".3mf") == std::string::npos) {
                block_action(out, "import_makerworld: url not allowed");
                return false;
            }
        }
        return true;
    }

    if (type == "menu_item") {
        block_action(out, "Blocked menu shortcut action");
        return false;
    }

    return true;
}

} // namespace

bool AssistantActionValidator::is_allowed_config_key(const std::string& key)
{
    const std::string normalized = AssistantActionExecutor::normalize_config_key(key);
    if (AssistantSettingRegistry::is_virtual_key(normalized))
        return true;
    return AssistantSettingRegistry::is_allowed_key(normalized);
}

AssistantActionSanitizeResult AssistantActionValidator::sanitize(nlohmann::json& root, const std::string& user_request)
{
    AssistantActionSanitizeResult result;
    if (!root.contains("actions") || !root["actions"].is_array())
        return result;

    nlohmann::json given = nlohmann::json::array();
    for (auto& action : root["actions"]) {
        if (action.is_object() && AssistantJson::str(action, "type") == "set_config")
            for (nlohmann::json& one : split_by_preset(action))
                given.push_back(std::move(one));
        else
            given.push_back(std::move(action));
    }
    nlohmann::json kept = nlohmann::json::array();
    for (auto& action : given) {
        if (kept.size() >= kMaxActionsPerTurn) {
            block_action(result, "Action limit reached (" + std::to_string(kMaxActionsPerTurn) + ")");
            break;
        }
        if (sanitize_one_action(action, user_request, result))
            kept.push_back(std::move(action));
    }
    root["actions"] = std::move(kept);
    return result;
}

}} // namespace
