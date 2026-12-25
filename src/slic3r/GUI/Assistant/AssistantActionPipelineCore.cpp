#include "AssistantActionPipelineCore.hpp"

#include "AssistantJsonUtil.hpp"

#include <algorithm>
#include <unordered_set>

namespace Slic3r { namespace GUI {

namespace {

bool has_own_target(const nlohmann::json& action)
{
    for (const char* key : {"object_id", "object_ids", "object_name", "object_index", "target"})
        if (action.contains(key) && !action[key].is_null())
            return true;
    return false;
}

} // namespace

std::string AssistantActionPipelineCore::action_fingerprint(const nlohmann::json& action)
{
    if (!action.is_object() || !action.contains("type"))
        return {};
    const std::string type = AssistantJson::str(action, "type");
    if (type == "set_config") {
        std::string fp = type + "|" + AssistantJson::str(action, "preset", "print");
        if (action.contains("filament_index"))
            fp += "|f" + action["filament_index"].dump();
        if (action.contains("options") && action["options"].is_object())
            fp += "|" + action["options"].dump();
        return fp;
    }
    if (type == "makerworld_search" || type == "makerworld_find_and_print")
        return type + "|" + AssistantJson::str(action, "query");
    if (type == "import_makerworld")
        return type + "|" + AssistantJson::str(action, "url") + "|" + AssistantJson::str(action, "design_id");
    return type + "|" + action.dump();
}

void AssistantActionPipelineCore::dedupe_actions_in_turn(nlohmann::json& root)
{
    if (!root.contains("actions") || !root["actions"].is_array())
        return;
    std::unordered_set<std::string> seen;
    nlohmann::json                  kept = nlohmann::json::array();
    for (const auto& a : root["actions"]) {
        const std::string type = a.is_object() ? AssistantJson::str(a, "type") : std::string();
        // The same action on another model or plate is not a duplicate.
        if (type == "select_object" || type == "select_plate" || type == "add_plate")
            seen.clear();
        const std::string fp = action_fingerprint(a);
        // Two copies are two copies.
        if (type == "clone_selection" || type == "add_plate" || fp.empty() || seen.insert(fp).second)
            kept.push_back(a);
    }
    root["actions"] = std::move(kept);
}

std::string AssistantActionPipelineCore::step_fingerprint(const nlohmann::json& root, const std::string& selection,
                                                          const std::function<bool(const std::string&)>& is_observation)
{
    if (!root.contains("actions") || !root["actions"].is_array())
        return {};
    std::string out, target;
    bool        selected = false;
    for (const auto& a : root["actions"]) {
        const std::string type = a.is_object() ? AssistantJson::str(a, "type") : std::string();
        if (type.empty())
            continue;
        if (type == "select_object" || type == "select_plate") {
            const std::vector<int> refs = object_refs(a);
            target.clear();
            for (int ref : refs)
                target += (target.empty() ? "" : ",") + std::to_string(ref);
            if (refs.empty() || type == "select_plate")
                target = a.dump();
            target += '\n';
            selected = true;
            continue;
        }
        if (is_observation(type))
            continue;
        // Which model the action worked on is part of what was done.
        if (type != "set_config" && type != "slice" && !has_own_target(a))
            out += selected ? target : selection + '\n';
        out += a.dump() + '\n';
    }
    return out;
}

std::vector<int> AssistantActionPipelineCore::object_refs(const nlohmann::json& action)
{
    std::vector<int> refs;
    const auto add = [&refs](const nlohmann::json& v) {
        const auto n = AssistantJson::number({{"v", v}}, "v");
        if (n && *n >= 0 && *n < 1e6)
            refs.push_back(static_cast<int>(*n));
        else
            refs.push_back(-1);
    };
    if (!action.is_object())
        return refs;
    if (action.contains("object_ids") && action["object_ids"].is_array() && !action["object_ids"].empty()) {
        for (const auto& v : action["object_ids"])
            add(v);
        return refs;
    }
    for (const char* key : {"object_id", "object_index"})
        if (action.contains(key) && !action[key].is_null()) {
            add(action[key]);
            return refs;
        }
    return refs;
}

std::vector<int> AssistantActionPipelineCore::current_indexes(const std::vector<int>& refs, const std::vector<size_t>& ids_before,
                                                              const std::vector<size_t>& ids_now)
{
    std::vector<int> out;
    for (int ref : refs) {
        int found = -1;
        if (ref >= 0 && ref < static_cast<int>(ids_before.size())) {
            const auto it = std::find(ids_now.begin(), ids_now.end(), ids_before[ref]);
            if (it != ids_now.end())
                found = static_cast<int>(it - ids_now.begin());
        }
        out.push_back(found);
    }
    return out;
}

}} // namespace
