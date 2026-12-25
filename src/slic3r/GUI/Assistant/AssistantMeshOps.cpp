#include "AssistantMeshOps.hpp"

#include "../GUI_App.hpp"
#include "../GUI_ObjectList.hpp"
#include "../Plater.hpp"
#include "../GLCanvas3D.hpp"
#include "../Selection.hpp"
#include "AssistantActionExecutor.hpp"
#include "AssistantMeshRepair.hpp"

#include "libslic3r/MeshAssist/MeshAssistEngine.hpp"
#include "libslic3r/Model.hpp"

#include <boost/format.hpp>

namespace Slic3r { namespace GUI {

namespace {

static GLCanvas3D* canvas_for_ops(Plater* plater)
{
    if (!plater)
        return nullptr;
    return plater->get_view3D_canvas3D();
}

static ModelObject* target_object(Plater* plater, const nlohmann::json& action, int& obj_idx)
{
    GLCanvas3D* canvas = canvas_for_ops(plater);
    if (!canvas)
        return nullptr;

    Selection& sel = canvas->get_selection();
    if (action.contains("object_id") && action["object_id"].is_number_integer()) {
        obj_idx = action["object_id"].get<int>();
    } else if (action.contains("object_index") && action["object_index"].is_number_integer()) {
        obj_idx = action["object_index"].get<int>();
    } else if (!sel.is_empty()) {
        obj_idx = sel.get_object_idx();
    } else {
        obj_idx = 0;
    }
    const ModelObjectPtrs& objects = plater->model().objects;
    return obj_idx >= 0 && static_cast<size_t>(obj_idx) < objects.size() ? objects[obj_idx] : nullptr;
}

static AssistantActionResult commit_mesh_change(Plater* plater, int obj_idx, const std::string& msg)
{
    AssistantActionResult result;
    ModelObject* obj = plater->model().objects[obj_idx];
    obj->invalidate_bounding_box();
    obj->ensure_on_bed();

    plater->changed_mesh(obj_idx);
    if (ObjectList* list = wxGetApp().obj_list())
        list->update_item_error_icon(obj_idx, -1);
    if (GLCanvas3D* canvas = canvas_for_ops(plater))
        canvas->reload_scene(false, false);
    AssistantActionExecutor::notify_plater_context_changed(true);

    result.success          = true;
    result.effective_change = true;
    result.message          = msg;
    return result;
}

bool health_entry_needs_repair(const nlohmann::json& entry)
{
    if (!entry.is_object())
        return false;
    if (entry.value("needs_repair", false))
        return true;
    if (!entry.value("valid", true))
        return false;
    return !entry.value("manifold", true) || entry.value("open_edges", 0) > 0
        || entry.value("degenerate_facets", 0) > 0 || entry.value("disconnected_facets", 0) > 0;
}

} // namespace

nlohmann::json AssistantMeshOps::summarize_mesh_health(const nlohmann::json& mesh_health)
{
    nlohmann::json summary = nlohmann::json::object();
    if (!mesh_health.is_array() || mesh_health.empty())
        return summary;

    int         volume_count     = 0;
    int         needing_repair   = 0;
    int         total_open_edges = 0;
    bool        any_manifold     = false;
    std::string worst_summary;

    for (const auto& entry : mesh_health) {
        if (!entry.is_object())
            continue;
        ++volume_count;
        if (health_entry_needs_repair(entry))
            ++needing_repair;
        total_open_edges += entry.value("open_edges", 0);
        if (entry.value("manifold", false))
            any_manifold = true;
        if (health_entry_needs_repair(entry) && worst_summary.empty())
            worst_summary = entry.value("summary", std::string{});
    }

    summary["volume_count"]       = volume_count;
    summary["needing_repair"]     = needing_repair;
    summary["plate_needs_repair"] = needing_repair > 0;
    summary["total_open_edges"]   = total_open_edges;
    summary["any_manifold"]       = any_manifold;
    if (!worst_summary.empty())
        summary["worst_summary"] = worst_summary;
    return summary;
}

nlohmann::json AssistantMeshOps::mesh_health_for_plate(Plater* plater)
{
    nlohmann::json arr = nlohmann::json::array();
    if (!plater)
        return arr;
    const Model& model = plater->model();
    for (size_t oi = 0; oi < model.objects.size(); ++oi) {
        const ModelObject* obj = model.objects[oi];
        if (!obj)
            continue;
        for (size_t vi = 0; vi < obj->volumes.size(); ++vi) {
            const MeshAssist::MeshHealthReport h = MeshAssist::analyze(obj->volumes[vi]->mesh());
            arr.push_back({
                {"object_index", static_cast<int>(oi)},
                {"volume_index", static_cast<int>(vi)},
                {"name", obj->name},
                {"valid", h.valid},
                {"manifold", h.manifold},
                {"open_edges", h.open_edges},
                {"degenerate_facets", h.degenerate_facets},
                {"disconnected_facets", h.disconnected_facets},
                {"volume_mm3", h.volume_mm3},
                {"size_mm", {h.size_mm.x(), h.size_mm.y(), h.size_mm.z()}},
                {"needs_repair", MeshAssist::needs_repair(h)},
                {"summary", h.summary},
            });
        }
    }
    return arr;
}

AssistantActionResult AssistantMeshOps::apply_repair_mesh(const nlohmann::json& action)
{
    AssistantActionResult result;
    Plater*               plater  = wxGetApp().plater();
    int                   obj_idx = -1;
    ModelObject*          obj     = target_object(plater, action, obj_idx);
    if (!obj) {
        result.message = "Load a model on the plate or select one, then try again.";
        return result;
    }

    if (action.contains("volume_index") && action["volume_index"].is_number_integer()) {
        const int vol_idx = action["volume_index"].get<int>();
        if (vol_idx < 0 || static_cast<size_t>(vol_idx) >= obj->volumes.size()) {
            result.message = "The model has no such part";
            return result;
        }
        if (!repair_model_part(*obj->volumes[vol_idx], result.message))
            return result;
        return commit_mesh_change(plater, obj_idx, "Repaired mesh");
    }

    const AssistantRepairReport report = repair_model_parts(*obj);
    if (report.broken == 0) {
        result.success = true;
        result.message = "No part of \"" + obj->name + "\" needs a repair";
        return result;
    }
    if (report.repaired == 0) {
        result.message = report.error;
        return result;
    }
    std::string msg = (boost::format("Repaired mesh of %1% of %2% broken part(s) (%3% → %4% open edges)")
                       % report.repaired % report.broken % report.open_edges_before % report.open_edges_after).str();
    if (report.repaired < report.broken)
        msg += ". Not repaired: " + report.error;
    return commit_mesh_change(plater, obj_idx, msg);
}

}} // namespace
