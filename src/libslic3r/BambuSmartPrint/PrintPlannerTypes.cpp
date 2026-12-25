#include "PrintPlannerTypes.hpp"
#include "ConfigSnapshot.hpp"

namespace Slic3r {
namespace BambuSmartPrint {

bool PrintGoal::has_intent(PrintGoalIntent i) const
{
    for (PrintGoalIntent v : intents)
        if (v == i)
            return true;
    return false;
}

bool PrintGoal::empty() const { return intents.empty() && user_text.empty(); }

bool PrintPlan::has_actions() const
{
    return root.contains("actions") && root["actions"].is_array() && !root["actions"].empty();
}

std::string PrintPlan::message() const
{
    if (root.contains("message") && root["message"].is_string())
        return root["message"].get<std::string>();
    return explanation.summary;
}

std::string plate_context_key(const PlateContext& ctx)
{
    const ModelAnalysis& m = ctx.mesh;
    std::string key = ctx.printer_id + "|" + std::to_string(ctx.plate_index) + "|" + ConfigSnapshot::fingerprint(ctx.base_config)
        + "|" + ConfigSnapshot::fingerprint(ctx.proposed_config);
    for (double v : { m.volume_mm3, m.height_mm, m.max_xy_mm, m.overhang_face_ratio, m.first_layer_contact_ratio })
        key += "|" + std::to_string(v);
    return key;
}

} // namespace BambuSmartPrint
} // namespace Slic3r
