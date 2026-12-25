#include "AssistContextBuilder.hpp"

#include "AssistantActionExecutor.hpp"
#include "AssistantAgentStateService.hpp"
#include "AssistantJsonUtil.hpp"
#include "AssistantMeshOps.hpp"

#ifndef ASSISTANT_HEADLESS_TEST
#include "../GUI_App.hpp"
#include "../Plater.hpp"
#endif

namespace Slic3r { namespace GUI {

namespace {

constexpr size_t kMaxStateChars = 48000;

nlohmann::json parse_context_json(const std::string& raw)
{
    try {
        return nlohmann::json::parse(raw);
    } catch (...) {
        return nlohmann::json::object();
    }
}

} // namespace

AssistContextBuilder::PrefetchBundle AssistContextBuilder::prefetch_for_goal(const std::string& user_goal,
                                                                                        bool korean)
{
    PrefetchBundle out;

    (void) user_goal;
    (void) korean;

#ifndef ASSISTANT_HEADLESS_TEST
    if (Plater* plater = wxGetApp().plater()) {
        out.mesh_health  = AssistantMeshOps::mesh_health_for_plate(plater);
        out.mesh_summary = AssistantMeshOps::summarize_mesh_health(out.mesh_health);
    }
#endif

    return out;
}

std::string AssistContextBuilder::build_initial_user_block(const std::string& user_goal,
                                                                 const nlohmann::json& plan_hint,
                                                                 const PrefetchBundle& prefetch, bool korean)
{
    (void) plan_hint;
    (void) korean;
    // The compact context: setting names come from find_setting, not from a
    // catalog of several hundred entries in every message.
    nlohmann::json slicer_context = parse_context_json(AssistantActionExecutor::build_compact_context_json());
    if (slicer_context.is_object()) {
        slicer_context.erase("print_intent");
        slicer_context.erase("config_proposal");
    }
    nlohmann::json block = {
        {"config_digest", AssistantAgentStateService::config_digest(user_goal)},
        {"slicer_context", std::move(slicer_context)},
    };
    if (prefetch.mesh_summary.is_object() && !prefetch.mesh_summary.empty())
        block["mesh_summary"] = prefetch.mesh_summary;

    // The request comes first and outside the JSON, so that shortening the state can never drop it.
    return "User request:\n" + user_goal
        + "\n\nRead the current slicer state below, then choose tools. Batch independent changes in one reply. "
          "Set done:true when the request is met. If it is only a question, answer it in message with done:true.\n\n"
          "Current slicer state (JSON):\n"
        + assistant_utf8_prefix(block.dump(2), kMaxStateChars);
}

}} // namespace
