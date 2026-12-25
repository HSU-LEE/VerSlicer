#include "AssistantResponseNormalizer.hpp"
#include "AssistantUserFlow.hpp"
#include "AssistantActionExecutor.hpp"
#include "AssistantIntentContext.hpp"
#include "AssistantJsonUtil.hpp"
#include "AssistantSettingRegistry.hpp"
#include "AssistantTelemetry.hpp"


namespace Slic3r { namespace GUI {

namespace {

static void normalize_set_config_shape(nlohmann::json& action)
{
    if (!action.is_object() || AssistantJson::str(action, "type") != "set_config")
        return;
    AssistantActionExecutor::coalesce_set_config_action_options(action);
}

static void prune_geometry_for_setting_only_requests(nlohmann::json& /*root*/, const std::string& /*user_req*/)
{
    // Geometry tools stay. The model decides; sentences do not strip them.
}

static void prune_unsafe_actions(nlohmann::json& root, const std::string& user_req)
{
    // Nothing is dropped here: the validator does that and tells the model why.
    prune_geometry_for_setting_only_requests(root, user_req);
    AssistantUserFlow::prune_navigation_for_config_fixes(root, user_req);
}

} // namespace

void AssistantResponseNormalizer::inject_rule_fallbacks(nlohmann::json& /*root*/, const std::string& /*user_request*/,
                                                   AssistantRuleFallbackScope /*scope*/)
{
}

bool AssistantResponseNormalizer::has_viable_set_config(const nlohmann::json& root)
{
    if (!root.contains("actions") || !root["actions"].is_array())
        return false;
    for (const auto& action : root["actions"]) {
        if (!action.is_object() || AssistantJson::str(action, "type") != "set_config")
            continue;
        if (!action.contains("options") || !action["options"].is_object() || action["options"].empty())
            continue;
        const std::string preset = AssistantJson::str(action, "preset", "print");
        for (auto it = action["options"].begin(); it != action["options"].end(); ++it) {
            const std::string key = AssistantActionExecutor::normalize_config_key(it.key());
            if (AssistantSettingRegistry::is_virtual_key(key))
                return true;
            if (AssistantSettingRegistry::is_allowed_key(key, preset))
                return true;
        }
    }
    return false;
}

void AssistantResponseNormalizer::reconcile_speed_intent_actions(nlohmann::json& /*root*/, const std::string& /*user_req*/)
{
}

AssistantNormalizeResult AssistantResponseNormalizer::normalize(nlohmann::json& root, const std::string& user_req,
                                                          bool include_makerworld, bool /*force_user_intent*/)
{
    AssistantNormalizeResult result;
    if (!root.contains("actions") || !root["actions"].is_array())
        root["actions"] = nlohmann::json::array();

    const size_t actions_before = root["actions"].size();
    for (auto& a : root["actions"]) {
        if (a.is_object())
            normalize_set_config_shape(a);
    }

    (void) include_makerworld;
    prune_unsafe_actions(root, user_req);

    for (auto& a : root["actions"]) {
        if (!a.is_object() || AssistantJson::str(a, "type") != "set_config")
            continue;
        if (a.contains("preset") && a["preset"].is_string() && a["preset"].get<std::string>().empty())
            a["preset"] = "print";
        if (a.contains("options") && a["options"].is_object())
            AssistantIntentContext::refine_set_config_options(a["options"], user_req);
    }

    if (root["actions"].size() > actions_before)
        AssistantTelemetry::normalize_injected_action("actions");
    (void) result;
    return result;
}

}} // namespace
