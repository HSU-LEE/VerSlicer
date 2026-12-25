#include "AssistantMeshOps.hpp"
#include "AssistantActionPipelineCore.hpp"
#include "AssistantCameraWatch.hpp"
#include "AssistantConfigApply.hpp"
#include "AssistantJsonUtil.hpp"
#include "AssistantLearningSummary.hpp"
#include "AssistantActionExecutor.hpp"
#include "AssistantActionRegistry.hpp"
#include "AssistantFailureDoctor.hpp"
#include "AssistantPrinterControl.hpp"
#include "AssistantWeakSpots.hpp"
#include "AssistantActionJsonExtract.hpp"
#include "AssistantActionValidator.hpp"
#include "AssistantConfig.hpp"
#include "AssistantContextBuilder.hpp"
#include "AssistantIntentContext.hpp"
#include "AssistantMakerWorldActions.hpp"
#include "AssistantPresetPick.hpp"
#include "AssistantSettingRegistry.hpp"
#include "AssistantSystemPrompts.hpp"
#include "AssistantResponseNormalizer.hpp"
#include "AssistantUserFlow.hpp"
#include "AssistantAgentStateService.hpp"
#include "AssistantSettingCatalogBuilder.hpp"
#include "AssistantSettingSearch.hpp"
#include "BambuLabWikiSearch.hpp"
#include "AssistantTelemetry.hpp"
#include "AssistantTransformMath.hpp"
#include "AiLocale.hpp"

#include "../BambuSmartPrint/BambuSmartPrintService.hpp"
#include "../GUI_App.hpp"
#include "../I18N.hpp"
#include "../UiDispatch.hpp"

#include "slic3r/GUI/GUI.hpp"
#include "slic3r/GUI/GUI_App.hpp"
#include "slic3r/GUI/Plater.hpp"
#include "slic3r/GUI/GLCanvas3D.hpp"
#include "slic3r/GUI/Selection.hpp"
#include "slic3r/GUI/PartPlate.hpp"
#include "slic3r/GUI/Tab.hpp"
#include "slic3r/GUI/I18N.hpp"
#include "slic3r/GUI/MainFrame.hpp"
#include "slic3r/GUI/Event.hpp"
#include "slic3r/GUI/GLToolbar.hpp"
#include "slic3r/GUI/GUI_Geometry.hpp"
#include "slic3r/GUI/Jobs/Job.hpp"
#include "slic3r/GUI/Jobs/Worker.hpp"

#include "libslic3r/BambuSmartPrint/ConfigVersionStack.hpp"
#include "libslic3r/Preset.hpp"
#include "libslic3r/PresetBundle.hpp"
#include "libslic3r/PrintConfig.hpp"
#include "libslic3r/Model.hpp"
#include "libslic3r/Utils.hpp"
#include "slic3r/Utils/UndoRedo.hpp"

#include <algorithm>
#include <boost/algorithm/string.hpp>
#include <boost/format.hpp>
#include <boost/log/trivial.hpp>
#include <filesystem>
#include <map>
#include <optional>
#include <sstream>
#include <stdexcept>
#include <thread>
#include <cassert>
#include <functional>
#include <unordered_map>
#include <unordered_set>
#include <wx/filefn.h>
#include <wx/glcanvas.h>
#include <wx/filename.h>

namespace Slic3r { namespace GUI {

namespace {

uint64_t s_batch_abort_serial = 0; // main thread only

/** Setting values from before the running batch, for "undo the last AI change". */
std::vector<BambuSmartPrint::ConfigVersionChange>* s_batch_undo = nullptr;

void remember_for_undo(const std::string& scope, const std::string& preset_name, const DynamicPrintConfig& before,
                       const std::vector<std::string>& applied_kvs)
{
    if (!s_batch_undo)
        return;
    for (const std::string& kv : applied_kvs) {
        const std::string key   = kv.substr(0, kv.find('='));
        const bool        known = std::any_of(s_batch_undo->begin(), s_batch_undo->end(), [&](const auto& c) {
            return c.key == key && c.scope == scope && c.preset == preset_name;
        });
        if (known || !before.has(key))
            continue; // the first value in the batch is the one to go back to
        BambuSmartPrint::ConfigVersionChange c;
        c.key       = key;
        c.scope     = scope;
        c.preset    = preset_name;
        c.old_value = before.opt_serialize(key);
        s_batch_undo->push_back(std::move(c));
    }
}

/** Longest silence of a background job (arrange) before the next action runs anyway. */
constexpr unsigned kJobWaitMs = 30000;

/** 3D prepare canvas — object transforms must not use preview canvas selection. */
GLCanvas3D* view3d_canvas_for_object_ops(Plater* plater)
{
    return plater ? plater->get_view3D_canvas3D() : nullptr;
}

std::vector<unsigned int> object_indices_on_current_plate(Plater* plater)
{
    std::vector<unsigned int> out;
    if (!plater)
        return out;
    PartPlateList& ppl = plater->get_partplate_list();
    const int      plate = ppl.get_curr_plate_index();
    Model&         model = plater->model();
    for (size_t i = 0; i < model.objects.size(); ++i) {
        if (model.objects[i]->instances.empty())
            continue;
        const int on_plate = ppl.find_instance_belongs(static_cast<int>(i), 0);
        if (on_plate == plate)
            out.push_back(static_cast<unsigned int>(i));
    }
    return out;
}

std::string object_label(const Model& model, int idx)
{
    return std::to_string(idx) + " \"" + model.objects[idx]->name + "\"";
}

/** The models an action names. Returns false when it names none.
 *  indexes stays empty and error says why when the named model is not there. */
bool named_objects(Plater* plater, const nlohmann::json& action, std::vector<int>& indexes, std::string& error)
{
    const Model& model = plater->model();
    const int    count = static_cast<int>(model.objects.size());
    const auto   not_found = [&](const std::string& what) {
        indexes.clear();
        error = "Model not found: " + what + ". Models:";
        for (int i = 0; i < count && i < 30; ++i)
            error += (i ? ", " : " ") + object_label(model, i);
        if (count == 0)
            error += " none";
    };

    indexes = AssistantActionPipelineCore::object_refs(action);
    if (!indexes.empty()) {
        for (int idx : indexes)
            if (idx < 0 || idx >= count) {
                not_found("number " + std::to_string(idx));
                break;
            }
        return true;
    }

    std::string name = AssistantJson::str(action, "object_name", AssistantJson::str(action, "target"));
    boost::algorithm::trim(name);
    if (name.empty() || boost::iequals(name, "selection") || boost::iequals(name, "selected"))
        return false;
    for (int i = 0; i < count; ++i)
        if (boost::iequals(model.objects[i]->name, name))
            indexes.push_back(i);
    if (indexes.empty())
        for (int i = 0; i < count; ++i)
            if (boost::icontains(model.objects[i]->name, name))
                indexes.push_back(i);
    if (indexes.empty())
        not_found("\"" + name + "\"");
    return true;
}

/** Whole models in the 3D view's selection. A selected part counts as its model. */
std::vector<int> selected_objects(Plater* plater)
{
    std::vector<int> out;
    if (GLCanvas3D* canvas = view3d_canvas_for_object_ops(plater))
        for (const auto& kv : canvas->get_selection().get_content())
            if (kv.first >= 0 && kv.first < static_cast<int>(plater->model().objects.size()))
                out.push_back(kv.first);
    return out;
}

/** Select what the action works on: the model it names, else the selection, else
 *  (when allowed) the models on the current plate. Fails rather than pick another model. */
bool select_for_action(Plater* plater, const nlohmann::json& action, bool plate_if_none, std::string& error)
{
    // Work on the Prepare canvas at once; the tab switch itself is queued.
    if (MainFrame* mf = wxGetApp().mainframe)
        mf->request_select_tab(MainFrame::tp3DEditor);
    plater->select_view_3D("3D");
    GLCanvas3D* canvas = view3d_canvas_for_object_ops(plater);
    if (!canvas) {
        error = "3D view not available";
        return false;
    }
    Selection& sel = canvas->get_selection();

    std::vector<int> want;
    if (named_objects(plater, action, want, error)) {
        if (want.empty())
            return false;
    } else {
        want = selected_objects(plater);
        // Whole instances are selected already; keep a choice of single copies.
        if (!want.empty() && sel.get_mode() == Selection::Instance)
            return true;
        if (want.empty() && plate_if_none)
            for (unsigned int idx : object_indices_on_current_plate(plater))
                want.push_back(static_cast<int>(idx));
        if (want.empty()) {
            error = plater->model().objects.empty() ? "No models on the plate"
                                                    : "No model is selected. Name one with object_id or object_name.";
            return false;
        }
    }

    sel.clear();
    for (int idx : want)
        sel.add_object(static_cast<unsigned int>(idx), false);
    if (sel.is_empty()) {
        error = "Could not select the model";
        return false;
    }
    return true;
}

struct InstanceState
{
    int         oi{-1};
    int         ii{-1};
    Transform3d matrix{Transform3d::Identity()};
};

std::vector<InstanceState> selected_instances(Plater* plater)
{
    std::vector<InstanceState> out;
    GLCanvas3D* canvas = view3d_canvas_for_object_ops(plater);
    if (!canvas)
        return out;
    const Model& model = plater->model();
    for (const auto& kv : canvas->get_selection().get_content()) {
        if (kv.first < 0 || kv.first >= static_cast<int>(model.objects.size()))
            continue;
        const ModelObject* mo = model.objects[kv.first];
        for (int ii : kv.second)
            if (ii >= 0 && ii < static_cast<int>(mo->instances.size()))
                out.push_back({kv.first, ii, mo->instances[ii]->get_matrix()});
    }
    return out;
}

bool instances_changed(Plater* plater, const std::vector<InstanceState>& before)
{
    const Model& model = plater->model();
    for (const InstanceState& s : before)
        if (AssistantTransformMath::matrices_differ(model.objects[s.oi]->instances[s.ii]->get_matrix().matrix(), s.matrix.matrix()))
            return true;
    return false;
}

double instance_yaw_degrees(const ModelInstance& mi)
{
    return AssistantTransformMath::yaw_degrees(mi.get_transformation().get_rotation_matrix().linear());
}

/** " position_mm is now (…), size_mm (…), rotation_z_deg …" for the first model. */
std::string instance_summary(Plater* plater, const InstanceState& s)
{
    const ModelObject*   mo   = plater->model().objects[s.oi];
    const ModelInstance* mi   = mo->instances[s.ii];
    const Vec3d          off  = mi->get_offset();
    const Vec3d          size = mo->instance_bounding_box(static_cast<size_t>(s.ii)).size();
    return (boost::format(" position_mm is now (%.2f, %.2f, %.2f), size_mm (%.2f, %.2f, %.2f), rotation_z_deg %.1f")
            % off.x() % off.y() % off.z() % size.x() % size.y() % size.z() % instance_yaw_degrees(*mi)).str();
}

Preset::Type preset_type_from_string(const std::string& s)
{
    if (s == "filament")
        return Preset::TYPE_FILAMENT;
    if (s == "printer")
        return Preset::TYPE_PRINTER;
    return Preset::TYPE_PRINT;
}

/** The preset config a set_config action writes to. */
struct ConfigTarget
{
    DynamicPrintConfig* cfg{nullptr};
    std::string         preset_name;
    // Set when the filament's preset is not the one open for editing. cfg is then
    // the stored preset: read it, but select the preset before writing.
    std::string         select_first;
    std::string         shared_by; // "filaments 1 and 2", when several use the preset
};

ConfigTarget config_target(const nlohmann::json& action)
{
    ConfigTarget out;
    auto*        bundle = wxGetApp().preset_bundle;
    if (!bundle)
        return out;
    const Preset::Type type = preset_type_from_string(AssistantJson::str(action, "preset", "print"));
    if (type == Preset::TYPE_PRINTER) {
        out.cfg         = &bundle->printers.get_edited_preset().config;
        out.preset_name = bundle->printers.get_edited_preset().name;
        return out;
    }
    if (type != Preset::TYPE_FILAMENT) {
        out.cfg         = &bundle->prints.get_edited_preset().config;
        out.preset_name = bundle->prints.get_edited_preset().name;
        return out;
    }

    out.cfg = &bundle->filaments.get_edited_preset().config;
    const std::vector<std::string>& slots  = bundle->filament_presets;
    const std::string&              edited = bundle->filaments.get_edited_preset().name;
    const auto                      index  = AssistantJson::number(action, "filament_index");
    std::string                     name   = edited;
    if (index && !slots.empty())
        name = slots[AssistantIntentContext::clamp_filament_index(static_cast<int>(*index), static_cast<int>(slots.size()))];
    else if (!slots.empty() && std::find(slots.begin(), slots.end(), edited) == slots.end())
        name = slots.front();
    out.preset_name = name;
    if (name != edited)
        if (Preset* preset = bundle->filaments.find_preset(name, false)) {
            out.cfg          = &preset->config;
            out.select_first = name;
        }
    if (std::count(slots.begin(), slots.end(), name) > 1)
        for (size_t i = 0; i < slots.size(); ++i)
            if (slots[i] == name)
                out.shared_by += (out.shared_by.empty() ? "filaments " : ", ") + std::to_string(i + 1);
    return out;
}

static bool is_blocked_calibration_menu_item(const std::string& menu, const std::string& item)
{
    if (AssistantContextBuilder::is_calibration_menu_name(menu))
        return true;
    return boost::icontains(item, "VFA") || AiLocale::label_mentions(item, {"Calibration"});
}

AssistantActionResult apply_set_config(const nlohmann::json& action)
{
    AssistantActionResult result;
    if (!wxGetApp().plater()) {
        result.message = "Plater not available";
        return result;
    }

    const std::string  preset = AssistantJson::str(action, "preset", "print");
    const Preset::Type ptype  = preset_type_from_string(preset);
    ConfigTarget       target = config_target(action);
    if (!target.cfg) {
        result.message = "Preset bundle not available";
        return result;
    }

    AssistantConfigApply::Result mut;
    {
        DynamicPrintConfig trial = *target.cfg;
        mut = AssistantConfigApply::apply(trial, action, /*skip_unchanged*/ true);
    }
    if (mut.ok && mut.changed > 0 && !target.select_first.empty()) {
        // A preset that is not open for editing must not be changed in place: it would
        // carry no "modified" mark and stay changed for every other project.
        PresetCollection& filaments = wxGetApp().preset_bundle->filaments;
        if (filaments.current_is_dirty()) {
            result.message = "The filament preset \"" + target.select_first + "\" is not the one open for editing, and the open one \""
                + filaments.get_edited_preset().name + "\" has unsaved changes. Ask the user to save or discard them first.";
            return result;
        }
        wxGetApp().plater()->sidebar().finish_param_edit(); // or the switch would reassign the filament slot
        Tab* tab = wxGetApp().get_tab(ptype);
        if (!tab || !tab->select_preset(target.select_first)) {
            result.message = "Could not open the filament preset \"" + target.select_first + "\"";
            return result;
        }
        target.cfg = &filaments.get_edited_preset().config;
    }
    DynamicPrintConfig* cfg = target.cfg;
    if (mut.ok && mut.changed > 0) {
        const DynamicPrintConfig before = *cfg;
        mut = AssistantConfigApply::apply(*cfg, action, /*skip_unchanged*/ true);
        remember_for_undo(ptype == Preset::TYPE_FILAMENT ? "filament" : ptype == Preset::TYPE_PRINTER ? "printer" : "print",
                          target.preset_name, before, mut.applied_kvs);
    }

    if (!mut.ok) {
        result.message = mut.errors.empty() ? "No settings updated" : mut.errors;
        AssistantTelemetry::set_config_applied(preset, mut.attempted, 0, false);
        return result;
    }

    if (mut.changed == 0) {
        result.success           = true;
        result.effective_change  = false;
        result.message           = "No settings changed (already at target values)";
        AssistantTelemetry::set_config_noop(preset);
        return result;
    }

    if (Tab* tab = wxGetApp().get_tab(ptype)) {
        tab->update_dirty();
        tab->update_changed_ui();
        tab->reload_config();
    }
    if (auto* plater = wxGetApp().plater()) {
        plater->on_config_change(wxGetApp().preset_bundle->full_config(false));
        plater->sidebar().update_presets(ptype);
        if (wxGetApp().mainframe)
            wxGetApp().mainframe->update_side_preset_ui();
    }

    std::string applied_summary;
    bool        stuck = true;
    for (const std::string& kv : mut.applied_kvs) {
        const auto eq = kv.find('=');
        if (eq == std::string::npos)
            continue;
        const std::string key  = kv.substr(0, eq);
        const std::string want = kv.substr(eq + 1);
        std::string       got  = want;
        try {
            got = cfg->opt_serialize(key);
        } catch (...) {
            stuck = false;
        }
        if (got != want)
            stuck = false;
        if (!applied_summary.empty())
            applied_summary += ", ";
        applied_summary += key + "=" + got;
    }
    if (!stuck) {
        result.message = "Setting did not stick: " + applied_summary;
        AssistantTelemetry::set_config_applied(preset, mut.attempted, 0, false);
        return result;
    }

    result.success          = true;
    result.effective_change = true;
    AssistantTelemetry::set_config_applied(preset, mut.attempted, mut.changed, false);
    result.message = "Applied " + applied_summary;
    if (!target.shared_by.empty())
        result.message += " (preset shared by " + target.shared_by + ")";
    if (!mut.errors.empty())
        result.message += ". Not applied: " + mut.errors;
    return result;
}

AssistantActionResult apply_transform(const nlohmann::json& action, const std::string& type)
{
    AssistantActionResult result;
    Plater* plater = wxGetApp().plater();
    if (!plater) {
        result.message = "Plater not available";
        return result;
    }
    if (!select_for_action(plater, action, /*plate_if_none*/ true, result.message))
        return result;
    GLCanvas3D* canvas = view3d_canvas_for_object_ops(plater);
    Selection&  sel    = canvas->get_selection();
    const std::vector<InstanceState> before = selected_instances(plater);
    if (before.empty()) {
        result.message = "Select at least one model on the plate";
        return result;
    }

    const auto nothing_to_do = [&result](const char* why) {
        result.success = true;
        result.message = why;
        return result;
    };
    // Axes are the bed's, whatever way the model was turned before.
    TransformationType tt;
    tt.set_world();
    tt.set_relative();
    std::string done;

    if (type == "translate") {
        const auto  axis = [&action](const char* a, const char* b) {
            return AssistantJson::number(action, a).value_or(AssistantJson::number(action, b).value_or(0.0));
        };
        const Vec3d delta(axis("x", "dx"), axis("y", "dy"), axis("z", "dz"));
        if (delta.norm() < 0.001)
            return nothing_to_do("Move distance is 0");
        sel.setup_cache();
        sel.translate(delta, tt);
        plater->take_snapshot(_u8L("AI Assistant: Move"), UndoRedo::SnapshotType::GizmoAction);
        canvas->do_move("");
        done = (boost::format("Moved selection by (%1%, %2%, %3%) mm") % delta.x() % delta.y() % delta.z()).str();
    } else if (type == "rotate") {
        // Degrees are added to the current orientation. "Rotate it 45 degrees" is +45° on the bed, not a no-op
        // when the model sends angle/degrees/yaw instead of z.
        Vec3d delta(AssistantJson::number(action, "x").value_or(0.0), AssistantJson::number(action, "y").value_or(0.0),
                    AssistantJson::number(action, "z").value_or(0.0));
        const bool absolute = AssistantJson::flag(action, "absolute");
        if (delta.cwiseAbs().maxCoeff() < 0.01)
            for (const char* key : {"angle", "degrees", "yaw", "rotation"})
                if (const auto v = AssistantJson::number(action, key)) {
                    delta.z() = *v;
                    break;
                }
        // absolute is a bed angle, not another spin. Only Z is used that way.
        if (absolute)
            delta.z() -= instance_yaw_degrees(*plater->model().objects[before.front().oi]->instances[before.front().ii]);
        for (int i = 0; i < 3; ++i)
            delta(i) = AssistantTransformMath::normalize_degrees(delta(i));
        if (delta.cwiseAbs().maxCoeff() < 0.01)
            return nothing_to_do("Rotation angle is 0");
        tt.set_independent(); // several models turn in place
        sel.setup_cache();
        sel.rotate(delta * (3.14159265358979323846 / 180.0), tt);
        plater->take_snapshot(_u8L("AI Assistant: Rotate"), UndoRedo::SnapshotType::GizmoAction);
        canvas->do_rotate("");
        if (std::abs(delta.x()) < 0.01 && std::abs(delta.y()) < 0.01)
            done = (boost::format("Rotated selection by %1%° on the bed") % delta.z()).str();
        else
            done = (boost::format("Rotated selection by (%1%, %2%, %3%)°") % delta.x() % delta.y() % delta.z()).str();
    } else if (type == "scale") {
        const AssistantTransformMath::ScaleFactors f = AssistantTransformMath::scale_factors(action);
        if (!f.valid()) {
            result.message = "Scale factor must be positive";
            return result;
        }
        if (f.identity())
            return nothing_to_do("Scale factor is 1");
        tt.set_joint();
        sel.setup_cache();
        sel.scale(Vec3d(f.x, f.y, f.z), tt);
        plater->take_snapshot(_u8L("AI Assistant: Scale"), UndoRedo::SnapshotType::GizmoAction);
        canvas->do_scale("");
        done = (boost::format("Scaled selection (x%1%, x%2%, x%3%)") % f.x % f.y % f.z).str();
    } else {
        result.message = "Unknown transform type";
        return result;
    }

    canvas->reload_scene(true, true);
    canvas->request_extra_frame();
    if (!instances_changed(plater, before)) {
        result.message = type == "translate" ? "Move did not change the model. Models stay on the bed, so moving up has no effect."
                                             : "The model did not change";
        return result;
    }
    result.success          = true;
    result.effective_change = true;
    result.message          = done + instance_summary(plater, before.front());
    return result;
}

AssistantActionResult apply_ui_select_tab(const nlohmann::json& action)
{
    AssistantActionResult result;
    MainFrame* mf = wxGetApp().mainframe;
    if (!mf) {
        result.message = "Main window not available";
        return result;
    }

    const std::string tab = action.value("tab", "");
    MainFrame::TabPosition pos = MainFrame::tp3DEditor;
    if (tab == "prepare" || tab == "editor" || tab == "3d")
        pos = MainFrame::tp3DEditor;
    else if (tab == "preview")
        pos = MainFrame::tpPreview;
    else if (tab == "monitor")
        pos = MainFrame::tpMonitor;
    else if (tab == "smart_print") {
        if (mf->page_index_for(MainFrame::tpSmartPrint) != wxNOT_FOUND)
            mf->select_tab(MainFrame::tpSmartPrint);
        else
            wxGetApp().open_smart_print();
        result.success = true;
        result.message = "Switched tab to " + tab;
        return result;
    }
    else if (tab == "home")
        pos = MainFrame::tpHome;
    else if (tab == "calibration") {
        if (mf->page_index_for(MainFrame::tpCalibration) == wxNOT_FOUND) {
            result.message = "Calibration tab not available";
            return result;
        }
        mf->select_tab(MainFrame::tpCalibration);
        result.success          = true;
        result.effective_change = true;
        result.message          = "Switched tab to calibration";
        return result;
    }
    else {
        result.message = "Unknown tab: " + tab;
        return result;
    }

    mf->select_tab(pos);
    result.success = true;
    result.message = "Switched tab to " + tab;
    return result;
}

// These actions call the plater directly and look at the result. An event posted to
// the plater would run after the whole batch, and most are bound to the 3D canvas only.

AssistantActionResult apply_slice(const nlohmann::json& action)
{
    AssistantActionResult result;
    Plater* plater = wxGetApp().plater();
    if (!plater) {
        result.message = "Plater not available";
        return result;
    }
    if (plater->model().objects.empty()) {
        result.message = "No model on the plate to slice";
        return result;
    }
    // Slicing cancels a running arrange.
    plater->get_ui_job_worker().wait_for_idle(kJobWaitMs);
    const bool  all = AssistantJson::str(action, "scope", "plate") == "all";
    SimpleEvent evt(all ? EVT_GLTOOLBAR_SLICE_ALL : EVT_GLTOOLBAR_SLICE_PLATE);
    plater->GetEventHandler()->ProcessEvent(evt);

    PartPlate* plate = plater->get_partplate_list().get_curr_plate();
    if (plater->is_background_process_slicing()) {
        result.success          = true;
        result.effective_change = true;
        result.message          = all ? "Started slicing (all plates)" : "Started slicing (current plate)";
    } else if (plate && plate->is_slice_result_valid()) {
        result.success = true;
        result.message = "The plate is already sliced";
    } else {
        result.message = "Slicing did not start. The app shows the reason: a model off the plate or too tall, a setting that does "
                         "not fit the printer, or an open editing tool.";
    }
    return result;
}

size_t instance_count(const Model& model)
{
    size_t n = 0;
    for (const ModelObject* mo : model.objects)
        n += mo->instances.size();
    return n;
}

AssistantActionResult apply_delete_selection(const nlohmann::json& action)
{
    AssistantActionResult result;
    Plater* plater = wxGetApp().plater();
    if (!plater) {
        result.message = "Plater not available";
        return result;
    }
    if (!select_for_action(plater, action, /*plate_if_none*/ false, result.message))
        return result;
    const size_t before = instance_count(plater->model());
    plater->remove_selected();
    const size_t after = instance_count(plater->model());
    if (after >= before) {
        result.message = "The model was not deleted";
        return result;
    }
    result.success          = true;
    result.effective_change = true;
    result.message          = "Deleted " + std::to_string(before - after) + " model(s)";
    return result;
}

AssistantActionResult apply_clone_selection(const nlohmann::json& action)
{
    AssistantActionResult result;
    Plater* plater = wxGetApp().plater();
    if (!plater) {
        result.message = "Plater not available";
        return result;
    }
    if (!select_for_action(plater, action, /*plate_if_none*/ true, result.message))
        return result;
    const int copies = static_cast<int>(std::clamp(
        AssistantJson::number(action, "copies").value_or(AssistantJson::number(action, "count").value_or(1.0)), 1.0, 50.0));
    const size_t before = plater->model().objects.size();
    {
        // Same steps as the Clone dialog, as one undo step.
        Plater::TakeSnapshot snapshot(plater, "Selection-clone");
        Selection& sel = view3d_canvas_for_object_ops(plater)->get_selection();
        sel.copy_to_clipboard();
        for (int i = 0; i < copies; ++i)
            sel.paste_from_clipboard();
    }
    const size_t added = plater->model().objects.size() - std::min(before, plater->model().objects.size());
    if (added == 0) {
        result.message = "The model was not copied";
        return result;
    }
    result.success          = true;
    result.effective_change = true;
    result.message          = "Added " + std::to_string(added) + " copy(s)";
    return result;
}

AssistantActionResult apply_arrange()
{
    AssistantActionResult result;
    Plater* plater = wxGetApp().plater();
    if (!plater) {
        result.message = "Plater not available";
        return result;
    }
    if (!plater->can_arrange()) {
        result.message = plater->model().objects.empty() ? "No models to arrange" : "Another job is still running. Try again when it is done.";
        return result;
    }
    // Arranging runs in the background; execute() waits for it before the next action.
    plater->set_prepare_state(Job::PREPARE_STATE_DEFAULT);
    plater->arrange();
    result.success          = true;
    result.effective_change = true;
    result.message          = "Arranged models on the plate";
    return result;
}

AssistantActionResult apply_arrange_objects()
{
    AssistantActionResult result;
    Plater* plater = wxGetApp().plater();
    if (!plater) {
        result.message = "Plater not available";
        return result;
    }
    PartPlate* plate = plater->get_partplate_list().get_curr_plate();
    if (!plate) {
        result.message = "No active plate";
        return result;
    }
    if (!plater->can_arrange()) {
        result.message = "Cannot arrange objects right now";
        return result;
    }
    plate->set_print_seq(PrintSequence::ByObject);
    plater->on_config_change(wxGetApp().preset_bundle->full_config(false));
    result = apply_arrange();
    if (result.success)
        result.message = "Arranged models by-object on the plate";
    return result;
}

AssistantActionResult apply_split_object(const nlohmann::json& action)
{
    AssistantActionResult result;
    Plater* plater = wxGetApp().plater();
    if (!plater) {
        result.message = "Plater not available";
        return result;
    }
    if (!select_for_action(plater, action, /*plate_if_none*/ true, result.message))
        return result;
    const std::vector<int> objects = selected_objects(plater);
    if (objects.size() != 1) {
        result.message = "Name one model to split";
        return result;
    }
    const size_t before = plater->model().objects.size();
    plater->split_object(objects.front());
    if (plater->model().objects.size() <= before) {
        result.message = "This model is one solid piece and cannot be split";
        return result;
    }
    result.success          = true;
    result.effective_change = true;
    result.message          = "Split model into separate objects";
    return result;
}

/** Mesh tools work on one model at a time and take its number. */
AssistantActionResult apply_to_each_model(const nlohmann::json& action, AssistantActionResult (*apply)(const nlohmann::json&))
{
    AssistantActionResult result;
    Plater* plater = wxGetApp().plater();
    if (!plater) {
        result.message = "Plater not available";
        return result;
    }
    if (!select_for_action(plater, action, /*plate_if_none*/ true, result.message))
        return result;
    for (int idx : selected_objects(plater)) {
        nlohmann::json one = action;
        for (const char* key : {"object_ids", "object_index", "object_name", "target"})
            one.erase(key);
        one["object_id"]              = idx;
        const AssistantActionResult r = apply(one);
        result.effective_change       = result.effective_change || r.effective_change;
        result.success                = result.success || r.success;
        result.message += (result.message.empty() ? "" : "; ") + r.message;
        if (!r.success)
            break;
    }
    return result;
}

/** The app's own Mirror command for each model: it turns all parts together and keeps their painting. */
AssistantActionResult apply_mirror(const nlohmann::json& action)
{
    AssistantActionResult result;
    Plater* plater = wxGetApp().plater();
    if (!plater) {
        result.message = "Plater not available";
        return result;
    }
    if (!select_for_action(plater, action, /*plate_if_none*/ true, result.message))
        return result;
    const std::string                axis   = boost::algorithm::to_lower_copy(AssistantJson::str(action, "axis", "x"));
    const std::vector<InstanceState> before = selected_instances(plater);
    if (before.empty()) {
        result.message = "Select at least one model on the plate";
        return result;
    }
    for (const InstanceState& s : before)
        if (plater->model().objects[s.oi]->is_cut()) {
            result.message = "\"" + plater->model().objects[s.oi]->name + "\" is a piece of a cut model and cannot be mirrored";
            return result;
        }

    // One model after the other, or they would trade places. Copies of a model follow the one that is mirrored.
    Plater::TakeSnapshot snapshot(plater, _u8L("AI Assistant: Mirror"));
    Selection&           sel  = view3d_canvas_for_object_ops(plater)->get_selection();
    int                  last = -1;
    for (const InstanceState& s : before) {
        if (s.oi == last)
            continue;
        last = s.oi;
        sel.clear();
        sel.add_instance(static_cast<unsigned int>(s.oi), static_cast<unsigned int>(s.ii), false);
        plater->mirror(axis == "z" ? Axis::Z : axis == "y" ? Axis::Y : Axis::X);
    }
    sel.clear();
    for (const InstanceState& s : before)
        sel.add_instance(static_cast<unsigned int>(s.oi), static_cast<unsigned int>(s.ii), false);

    if (!instances_changed(plater, before)) {
        result.message = "The model did not change";
        return result;
    }
    result.success          = true;
    result.effective_change = true;
    result.message          = "Mirrored model on axis " + axis;
    return result;
}

AssistantActionResult apply_find_setting(const nlohmann::json& action)
{
    AssistantActionResult result;
    std::string query = AssistantJson::str(action, "query", AssistantJson::str(action, "name"));
    boost::algorithm::trim(query);
    if (query.empty()) {
        result.message = "find_setting needs query";
        return result;
    }

    const std::vector<AssistantSettingSearchHit> hits = AssistantSettingSearch::search(query, 2, 8);
    std::vector<std::string> keys;
    keys.reserve(hits.size());
    for (const AssistantSettingSearchHit& hit : hits) {
        if (AssistantSettingCatalogBuilder::is_restricted_key(hit.key))
            continue;
        // The key set_config would write, once: retraction exists in the printer and the filament preset.
        const std::string key = AssistantConfigApply::normalize_key(hit.key);
        if (std::find(keys.begin(), keys.end(), key) == keys.end())
            keys.push_back(key);
    }

    const bool ko = AssistantContextBuilder::ui_prefers_korean();
    const DynamicPrintConfig* print_cfg = nullptr;
    const DynamicPrintConfig* filament_cfg = nullptr;
    if (wxGetApp().preset_bundle) {
        print_cfg    = &wxGetApp().preset_bundle->prints.get_edited_preset().config;
        filament_cfg = &wxGetApp().preset_bundle->filaments.get_edited_preset().config;
    }
    nlohmann::json found = AssistantSettingSearch::lookup(keys, print_cfg, filament_cfg, ko);
    if (print_cfg) {
        // A filament setting left at "nil" uses the printer's own value.
        const DynamicPrintConfig& printer_cfg = wxGetApp().preset_bundle->printers.get_edited_preset().config;
        for (auto& e : found) {
            const std::string key = AssistantJson::str(e, "key");
            if (key.rfind("filament_", 0) == 0 && AssistantJson::str(e, "current").find("nil") != std::string::npos
                && printer_cfg.has(key.substr(9)))
                e["current"] = printer_cfg.opt_serialize(key.substr(9));
        }
    }
    result.success          = true;
    result.effective_change = false;
    result.message          = found.dump(2);
    return result;
}

AssistantActionResult apply_get_state(const nlohmann::json& action)
{
    (void) action;
    AssistantActionResult result;
    result.success          = true;
    result.effective_change = false;
    result.message          = AssistantAgentStateService::snapshot_json();
    return result;
}

AssistantActionResult apply_list_objects(const nlohmann::json& action)
{
    (void) action;
    AssistantActionResult result;
    Plater* plater = wxGetApp().plater();
    if (!plater) {
        result.message = "Plater not available";
        return result;
    }
    result.success          = true;
    result.effective_change = false;
    result.message          = AssistantAgentStateService::objects_json().dump(2);
    return result;
}

AssistantActionResult apply_select_object(const nlohmann::json& action)
{
    AssistantActionResult result;
    Plater* plater = wxGetApp().plater();
    if (!plater) {
        result.message = "Plater not available";
        return result;
    }
    std::vector<int> named;
    if (!named_objects(plater, action, named, result.message)) {
        result.message = "select_object needs object_id or object_name";
        return result;
    }
    if (named.empty() || !select_for_action(plater, action, /*plate_if_none*/ false, result.message))
        return result;
    result.success = true; // looking at a model changes nothing
    result.message = "Selected";
    for (int idx : named)
        result.message += " " + object_label(plater->model(), idx);
    return result;
}

AssistantActionResult apply_add_plate()
{
    AssistantActionResult result;
    Plater* plater = wxGetApp().plater();
    if (!plater) {
        result.message = "Plater not available";
        return result;
    }
    if (!plater->can_add_plate()) {
        result.message = "Cannot add plate right now";
        return result;
    }
    GLCanvas3D* canvas = view3d_canvas_for_object_ops(plater);
    wxGLCanvas* wx_canvas = canvas ? canvas->get_wxglcanvas() : nullptr;
    if (!wx_canvas) {
        result.message = "3D view not available";
        return result;
    }
    // At once, so that the next action can use the new plate.
    const int   before = plater->get_partplate_list().get_plate_count();
    SimpleEvent evt(EVT_GLTOOLBAR_ADD_PLATE);
    wx_canvas->GetEventHandler()->ProcessEvent(evt);
    if (plater->get_partplate_list().get_plate_count() <= before) {
        result.message = "The plate was not added";
        return result;
    }
    result.success          = true;
    result.effective_change = true;
    result.message = "Added plate. plate_index is now " + std::to_string(plater->get_partplate_list().get_curr_plate_index());
    return result;
}

AssistantActionResult apply_delete_plate()
{
    AssistantActionResult result;
    Plater* plater = wxGetApp().plater();
    if (!plater) {
        result.message = "Plater not available";
        return result;
    }
    if (!plater->can_delete_plate()) {
        result.message = "Cannot delete plate right now";
        return result;
    }
    const int before = plater->get_partplate_list().get_plate_count();
    plater->delete_plate();
    if (plater->get_partplate_list().get_plate_count() >= before) {
        result.message = "The plate was not deleted";
        return result;
    }
    result.success          = true;
    result.effective_change = true;
    result.message          = "Deleted plate";
    return result;
}

AssistantActionResult apply_select_plate(const nlohmann::json& action)
{
    AssistantActionResult result;
    Plater* plater = wxGetApp().plater();
    if (!plater) {
        result.message = "Plater not available";
        return result;
    }
    if (!action.contains("plate_index") || !action["plate_index"].is_number_integer()) {
        result.message = "select_plate: missing plate_index";
        return result;
    }
    const int idx = action["plate_index"].get<int>();
    if (plater->select_plate(idx) != 0) {
        result.message = "select_plate failed";
        return result;
    }
    result.success          = true;
    result.effective_change = true;
    result.message          = "Selected plate " + std::to_string(idx);
    return result;
}

AssistantActionResult apply_open_calibration()
{
    AssistantActionResult result;
    MainFrame* mf = wxGetApp().mainframe;
    if (!mf) {
        result.message = "Main window not available";
        return result;
    }
    if (mf->page_index_for(MainFrame::tpCalibration) == wxNOT_FOUND) {
        result.message = "Calibration tab not available";
        return result;
    }
    mf->select_tab(MainFrame::tpCalibration);
    result.success          = true;
    result.effective_change = true;
    result.message          = "Opened calibration tab";
    return result;
}

AssistantActionResult apply_select_preset(const nlohmann::json& action)
{
    AssistantActionResult result;
    Plater*               plater = wxGetApp().plater();
    PresetBundle*         bundle = wxGetApp().preset_bundle;
    if (!plater || !bundle) {
        result.message = "Presets not available";
        return result;
    }
    const std::string kind  = AssistantJson::str(action, "preset", "print");
    const auto        index = AssistantJson::number(action, "filament_index");
    // Checked before the review already, but an action before this one may have changed the printer.
    const AssistantPresetPick pick = pick_assistant_preset(*bundle, kind, AssistantJson::str(action, "name"), index);
    if (pick.name.empty()) {
        result.message = pick.error;
        return result;
    }

    if (kind == "filament")
        plater->sidebar().finish_param_edit(); // or the switch would go to the filament open for editing
    std::string selected;
    if (kind == "filament" && bundle->filament_presets.size() > 1) {
        // As the filament list in the sidebar does.
        const size_t slot = static_cast<size_t>(*index);
        bundle->set_filament_preset(slot, pick.name);
        plater->update_project_dirty_from_presets();
        bundle->export_selections(*wxGetApp().app_config);
        plater->sidebar().update_presets(Preset::TYPE_FILAMENT);
        plater->on_config_change(bundle->full_config());
        selected = bundle->filament_presets[slot];
    } else {
        BambuSmartPrintService::select_preset(plater, preset_type_from_string(kind), pick.name);
        selected = assistant_preset_collection(*bundle, kind).get_edited_preset().name;
    }
    if (selected != pick.name) {
        result.message = "The " + kind + " preset is still \"" + selected + "\"";
        return result;
    }
    result.success          = true;
    result.effective_change = true;
    result.message          = "Selected " + kind + " preset: " + pick.name;
    return result;
}

AssistantActionResult apply_save_project(const nlohmann::json& action)
{
    AssistantActionResult result;
    Plater* plater = wxGetApp().plater();
    if (!plater) {
        result.message = "Plater not available";
        return result;
    }
    const bool save_as = action.value("save_as", false);
    if (plater->save_project(save_as) != wxID_YES) {
        result.message = "Save project failed or was cancelled";
        return result;
    }
    result.success          = true;
    result.effective_change = true;
    result.message          = save_as ? "Saved project (Save As)" : "Saved project";
    return result;
}

AssistantActionResult apply_add_model(const nlohmann::json& action)
{
    AssistantActionResult result;
    Plater* plater = wxGetApp().plater();
    if (!plater) {
        result.message = "Plater not available";
        return result;
    }
    if (!action.contains("path") || !action["path"].is_string()) {
        result.message = "add_model: missing string 'path'";
        return result;
    }
    const std::string path = action["path"].get<std::string>();
    if (path.empty()) {
        result.message = "add_model: empty path";
        return result;
    }
    // Validate path early to avoid confusing "no geometry" errors.
    {
        const wxString wx_path = wxString::FromUTF8(path);
        const wxFileName fn(wx_path);
        if (!fn.IsAbsolute()) {
            result.message = "add_model: path must be absolute";
            return result;
        }
        if (!wxFileExists(wx_path)) {
            result.message = "add_model: file not found";
            return result;
        }
        std::error_code ec;
        const auto fsize = std::filesystem::file_size(std::filesystem::path(path), ec);
        if (!ec && fsize == 0) {
            result.message = "add_model: file is empty";
            return result;
        }
        std::string ext = fn.GetExt().utf8_string();
        boost::algorithm::to_lower(ext);
        // Keep this list intentionally strict to prevent trying to load random non-geometry files.
        static const std::unordered_set<std::string> kAllowed = {
            "stl", "3mf", "obj", "amf", "step", "stp",
        };
        if (ext.empty()) {
            result.message = "add_model: missing file extension";
            return result;
        }
        if (kAllowed.find(ext) == kAllowed.end()) {
            result.message = "add_model: unsupported file type (." + ext + ")";
            return result;
        }
    }
    plater->add_model(false, path);
    result.success = true;
    result.message = "Imported model: " + path;
    return result;
}

AssistantActionResult apply_menu_item(const nlohmann::json& action)
{
    AssistantActionResult result;
    MainFrame* mf = wxGetApp().mainframe;
    if (!mf) {
        result.message = "Main window not available";
        return result;
    }

    const std::string menu = action.value("menu", "");
    const std::string item = action.value("item", "");
    if (menu.empty() || item.empty()) {
        result.message = "menu_item: requires 'menu' and 'item'";
        return result;
    }

    const std::string key = menu + "|" + item;
    // Explicitly block G-code export via AI.
    if (boost::iequals(item, "Export G-code") || boost::istarts_with(item, "Export G-code")) {
        result.message = "Blocked: Export G-code is disabled for AI control";
        return result;
    }
    // Block saving/exporting, printing/sending and quitting. Menu labels are
    // translated, so each word is matched in English and in the UI language.
    const bool is_file_menu = AiLocale::label_mentions(menu, {"File"});
    if (is_file_menu && AiLocale::label_mentions(item, {"Save", "Export"})) {
        result.message = "Blocked: file saving/export is disabled for AI control";
        return result;
    }
    // The AI never starts a print: block anything that prints, sends or uploads.
    if (AiLocale::label_mentions(item, {"Print plate", "Print all", "Print", "Send", "Upload"})) {
        result.message = "Blocked: sending to the printer is disabled for AI control";
        return result;
    }
    if (AiLocale::label_mentions(item, {"Quit", "Exit"})) {
        result.message = "Blocked: quitting the application is disabled for AI control";
        return result;
    }
    if (is_blocked_calibration_menu_item(menu, item)) {
        result.message = "Blocked: calibration wizards (e.g. VFA test) are disabled for AI control";
        return result;
    }
    if (!mf->open_menubar_item(wxString::FromUTF8(menu), wxString::FromUTF8(item))) {
        result.message = "Menu item not found: " + key;
        return result;
    }
    result.success = true;
    result.message = "Menu: " + key;
    return result;
}

} // namespace

std::string AssistantActionExecutor::normalize_config_key(const std::string& key)
{
    return AssistantConfigApply::normalize_key(key);
}

void AssistantActionExecutor::normalize_set_config_options(nlohmann::json& options)
{
    AssistantConfigApply::normalize_options(options);
}

void AssistantActionExecutor::augment_actions_from_user_text(nlohmann::json& /*root*/, const std::string& /*user_request*/)
{
}

void AssistantActionExecutor::boost_actions_from_user_text(nlohmann::json& /*root*/, const std::string& /*user_request*/)
{
}

AssistantSetConfigDryRunResult AssistantActionExecutor::dry_run_set_config(const nlohmann::json& action)
{
    AssistantSetConfigDryRunResult out;
#ifdef ASSISTANT_HEADLESS_TEST
    (void) action;
    out.ok        = true;
    out.attempted = true;
    out.changed   = true;
    return out;
#endif
    const DynamicPrintConfig* live = config_target(action).cfg;
    if (!live) {
        out.errors = "Preset bundle not available";
        return out;
    }
    DynamicPrintConfig                 trial = *live;
    const AssistantConfigApply::Result mut   = AssistantConfigApply::apply(trial, action, /*skip_unchanged*/ true);
    out.ok        = mut.ok;
    out.attempted = mut.attempted;
    out.changed   = mut.changed;
    out.errors    = mut.errors;
    return out;
}

void AssistantActionExecutor::apply_set_config_actions_to_config(DynamicPrintConfig& cfg, const nlohmann::json& root)
{
    if (!root.contains("actions") || !root["actions"].is_array())
        return;
    for (const auto& action : root["actions"]) {
        if (!action.is_object() || action.value("type", "") != "set_config")
            continue;
        const AssistantConfigApply::Result mut = AssistantConfigApply::apply(cfg, action, /*skip_unchanged*/ true);
        if (!mut.ok)
            break;
    }
}

std::vector<AssistantConfigChange> AssistantActionExecutor::preview_config_changes(const nlohmann::json& root)
{
    std::vector<AssistantConfigChange> out;
    if (!root.contains("actions") || !root["actions"].is_array())
        return out;
    // Each action against the preset it writes to. The joined config of all
    // filaments would show "215,220 -> 215" for a change of one filament.
    std::map<const DynamicPrintConfig*, DynamicPrintConfig> pending;
    for (const auto& action : root["actions"]) {
        if (!action.is_object() || AssistantJson::str(action, "type") != "set_config")
            continue;
        const ConfigTarget        target = config_target(action);
        const DynamicPrintConfig* live   = target.cfg;
        if (!live)
            continue;
        DynamicPrintConfig&      cfg    = pending.emplace(live, *live).first->second;
        const DynamicPrintConfig before = cfg;
        for (const std::string& kv : AssistantConfigApply::apply(cfg, action, /*skip_unchanged*/ true).applied_kvs) {
            const std::string key = kv.substr(0, kv.find('='));
            out.push_back({key, before.opt_serialize(key), cfg.opt_serialize(key), AssistantJson::str(action, "preset", "print"),
                           target.preset_name});
        }
    }
    return out;
}

bool AssistantActionExecutor::fetch_wiki_pages(const nlohmann::json& root, std::function<void(nlohmann::json)> done)
{
    const auto wants_pages = [](const nlohmann::json& a) {
        return AssistantJson::str(a, "type") == "wiki_search" && !AssistantJson::str(a, "query").empty() && !a.contains("pages");
    };
    if (!root.contains("actions") || !root["actions"].is_array()
        || std::none_of(root["actions"].begin(), root["actions"].end(), wants_pages))
        return false;
    const bool ko = AssistantContextBuilder::ui_prefers_korean();
    std::thread([root = nlohmann::json(root), ko, wants_pages, done = std::move(done)]() mutable {
        for (auto& action : root["actions"]) {
            if (!wants_pages(action))
                continue;
            action["pages"] = nlohmann::json::array();
            try {
                action["pages"] = BambuLabWikiSearch::build_wiki_context_from_queries({AssistantJson::str(action, "query")}, ko, 2, 1400);
            } catch (const std::exception& e) {
                BOOST_LOG_TRIVIAL(warning) << "Assistant wiki search: " << e.what();
            }
        }
        post_to_ui([done = std::move(done), root = std::move(root)]() { done(root); });
    }).detach();
    return true;
}

std::string AssistantActionExecutor::describe_target(const nlohmann::json& action)
{
    Plater* plater = wxGetApp().plater();
    if (!plater)
        return {};
    std::vector<int> objects;
    std::string      error;
    if (!named_objects(plater, action, objects, error))
        objects = selected_objects(plater);
    std::string out;
    for (int idx : objects)
        out += (out.empty() ? "" : ", ") + plater->model().objects[idx]->name;
    return out;
}

std::string AssistantActionExecutor::selected_object_ids()
{
    Plater*     plater = wxGetApp().plater();
    std::string out;
    if (plater)
        for (int idx : selected_objects(plater))
            out += (out.empty() ? "" : ",") + std::to_string(idx);
    return out;
}

void AssistantActionExecutor::abort_running_batch()
{
    ++s_batch_abort_serial;
}

void AssistantActionExecutor::invalidate_context_cache()
{
    AssistantContextBuilder::invalidate_context_cache();
}

void AssistantActionExecutor::notify_plater_context_changed(bool clear_coach_dedup)
{
    AssistantContextBuilder::notify_plater_context_changed(clear_coach_dedup);
}

std::string AssistantActionExecutor::fit_context_json_to_limit(std::string json, size_t max_chars)
{
    return AssistantContextBuilder::fit_context_json_to_limit(std::move(json), max_chars);
}

std::string AssistantActionExecutor::build_system_prompt(bool apply_mode)
{
    const bool ko = AssistantContextBuilder::ui_prefers_korean();
    if (apply_mode)
        return AssistantSystemPrompts::apply_system_prompt(ko);
    return AssistantSystemPrompts::question_system_prompt(ko);
}

std::string AssistantActionExecutor::build_context_json()
{
    return AssistantContextBuilder::build_context_json();
}

std::string AssistantActionExecutor::build_compact_context_json()
{
    return AssistantContextBuilder::build_compact_context_json();
}

nlohmann::json AssistantActionExecutor::extract_action_json(const std::string& assistant_text)
{
    return extract_assistant_action_json(assistant_text);
}

namespace {

// The pages are fetched before the batch runs (fetch_wiki_pages); this only hands them on.
AssistantActionResult apply_wiki_search(const nlohmann::json& action)
{
    AssistantActionResult result;
    const std::string     query = AssistantJson::str(action, "query");
    if (query.empty()) {
        result.message = "wiki_search needs query";
    } else if (!action.contains("pages")) {
        result.message = "The help pages are not available here";
    } else {
        result.success = true;
        result.message = nlohmann::json{{"query", query}, {"pages", action["pages"]}}.dump();
    }
    return result;
}

using ActionHandler = std::function<AssistantActionResult(const nlohmann::json&)>;

// One entry per executable action type. Keep in sync with AssistantActionRegistry;
// "slice" is deferred by execute() and never dispatched here.
const std::unordered_map<std::string, ActionHandler>& action_handlers()
{
    static const std::unordered_map<std::string, ActionHandler> handlers = [] {
        std::unordered_map<std::string, ActionHandler> h;
        h["get_state"]        = apply_get_state;
        h["find_setting"]     = apply_find_setting;
        h["wiki_search"]      = apply_wiki_search;
        h["printer_control"] = AssistantPrinterControl::apply;
        h["printer_diagnostics"] = [](const nlohmann::json&) {
            return AssistantActionResult{true, false, AssistantFailureDoctor::printer_diagnostics_json().dump()};
        };
        h["list_objects"]     = apply_list_objects;
        h["select_object"]    = apply_select_object;
        h["set_config"]       = apply_set_config;
        h["show_weak_spots"]  = AssistantWeakSpots::apply;
        h["what_was_learned"] = AssistantLearningSummary::apply;
        h["camera_watch"]     = AssistantCameraWatch::apply;
        h["report_print_result"] = AssistantLearningSummary::report_result;
        h["ui_select_tab"]    = apply_ui_select_tab;
        h["open_calibration"] = [](const nlohmann::json&) { return apply_open_calibration(); };
        h["delete_selection"] = apply_delete_selection;
        h["clone_selection"]  = apply_clone_selection;
        h["arrange"]          = [](const nlohmann::json&) { return apply_arrange(); };
        h["arrange_objects"]  = [](const nlohmann::json&) { return apply_arrange_objects(); };
        h["split_object"]     = apply_split_object;
        h["split_mesh"]       = h["split_object"];
        h["save_project"]     = apply_save_project;
        h["add_plate"]        = [](const nlohmann::json&) { return apply_add_plate(); };
        h["delete_plate"]     = [](const nlohmann::json&) { return apply_delete_plate(); };
        h["select_plate"]     = apply_select_plate;
        h["select_preset"]    = apply_select_preset;
        h["add_model"]        = apply_add_model;
        h["menu_item"]        = apply_menu_item;
        for (const char* t : {"translate", "rotate", "scale"})
            h[t] = [t](const nlohmann::json& a) { return apply_transform(a, t); };
        h["repair_mesh"] = [](const nlohmann::json& a) { return apply_to_each_model(a, AssistantMeshOps::apply_repair_mesh); };
        h["mirror_mesh"] = apply_mirror;
        for (const char* t : {"open_smart_print", "run_smart_print", "open_setup", "export_gcode",
                              "rollback_apply"})
            h[t] = [](const nlohmann::json& a) { return AssistantUserFlow::apply_flow_action(a, wxGetApp().plater()); };
        for (const char* t : {"makerworld_search", "makerworld_find_and_print", "import_makerworld"})
            h[t] = AssistantMakerWorldActions::apply;
#ifndef NDEBUG
        for (const auto& spec : AssistantActionRegistry::all())
            assert(h.count(spec.type) || std::string(spec.type) == "slice");
#endif
        return h;
    }();
    return handlers;
}

} // namespace

std::vector<AssistantActionResult> AssistantActionExecutor::execute(const nlohmann::json& root)
{
    std::vector<AssistantActionResult> results;
    if (wxGetApp().is_closing())
        return results;
    if (!root.contains("actions") || !root["actions"].is_array())
        return results;

    // Applying AI actions may switch presets or reload configs that would
    // otherwise raise "unsaved changes" / substitution modals. The user asked
    // for these to resolve automatically (discard), so suppress them for the
    // whole batch. Re-entrant: nests safely inside an orchestrator scope.
    AiAutomationScope automation_scope;

    // One undo step for the actions that change the model or a plate and take no
    // snapshot of their own. A step for reading would clear Redo and mark the project changed.
    bool needs_batch_snapshot = false;
    for (const auto& action : root["actions"]) {
        const std::string type = action.is_object() ? AssistantJson::str(action, "type") : std::string();
        if (type == "repair_mesh" || type == "arrange_objects")
            needs_batch_snapshot = true;
    }
    if (needs_batch_snapshot) {
        if (Plater* plater = wxGetApp().plater())
            plater->take_snapshot(_u8L("AI Assistant"),
                                  UndoRedo::SnapshotType::Action);
    }

    // Object numbers in the batch mean the models as they were when it was written.
    const auto object_ids = [] {
        std::vector<size_t> ids;
        if (Plater* plater = wxGetApp().plater())
            for (const ModelObject* mo : plater->model().objects)
                ids.push_back(mo->id().id);
        return ids;
    };
    const std::vector<size_t> ids_before = object_ids();
    const uint64_t            serial     = s_batch_abort_serial;
    std::vector<BambuSmartPrint::ConfigVersionChange> undo;
    // An action may let another batch run while it waits; each keeps its own list.
    ScopeGuard restore_undo([outer = s_batch_undo] { s_batch_undo = outer; });
    s_batch_undo = &undo;

    bool           config_effective_change = false;
    int            slice_index             = -1; // sliced last, after every change
    bool           arranging               = false;
    int            index                   = -1;
    for (const auto& given : root["actions"]) {
        ++index;
        if (serial != s_batch_abort_serial || wxGetApp().is_closing())
            break; // Stop was pressed while an action let the app handle events
        const std::string type = given.is_object() ? AssistantJson::str(given, "type") : std::string();
        if (type.empty())
            continue;
        if (type == "slice") {
            slice_index = index;
            continue;
        }
        if (arranging) {
            if (Plater* plater = wxGetApp().plater())
                plater->get_ui_job_worker().wait_for_idle(kJobWaitMs);
            arranging = false;
        }

        nlohmann::json action = given;
        if (const std::vector<int> refs = AssistantActionPipelineCore::object_refs(action); !refs.empty()) {
            const std::vector<int> now = AssistantActionPipelineCore::current_indexes(refs, ids_before, object_ids());
            for (const char* key : {"object_id", "object_ids", "object_index"})
                action.erase(key);
            if (now.size() == 1)
                action["object_id"] = now.front();
            else
                action["object_ids"] = now;
        }

        const auto&        handlers = action_handlers();
        const auto         handler  = handlers.find(type);
        AssistantActionResult result;
        try {
            // Model-written JSON can carry unexpected types (e.g. "query": 123), and
            // nlohmann's value() throws on those. One bad action must not end the app.
            result = handler != handlers.end() ? handler->second(action)
                                               : AssistantActionResult{false, false, "Unknown action: " + type};
        } catch (const std::exception& e) {
            BOOST_LOG_TRIVIAL(error) << "AI action " << type << " threw: " << e.what();
            result = AssistantActionResult{false, false, "Action failed: " + type + " (" + e.what() + ")"};
        }

        if (type == "set_config" && result.effective_change)
            config_effective_change = true;
        if ((type == "arrange" || type == "arrange_objects") && result.success)
            arranging = true;
        if (!result.message.empty())
            AssistantTelemetry::action_executed(type, result.success, result.effective_change);
        result.action_index = index;
        results.push_back(std::move(result));
    }

    if (config_effective_change)
        invalidate_context_cache();
    if (!undo.empty()) {
        Plater* plater = wxGetApp().plater();
        BambuSmartPrint::ConfigVersionStack::instance().push(
            "assistant", "local", plater ? plater->get_partplate_list().get_curr_plate_index() : 0, std::move(undo));
    }
    if (slice_index >= 0 && serial == s_batch_abort_serial && !wxGetApp().is_closing()) {
        AssistantActionResult result = apply_slice(root["actions"][slice_index]);
        result.action_index          = slice_index;
        if (result.success)
            AssistantIntentContext::mark_pending_slice_feedback();
        results.push_back(std::move(result));
    }

    return results;
}

void AssistantActionExecutor::coalesce_set_config_action_options(nlohmann::json& action)
{
    AssistantConfigApply::coalesce_options(action);
}

nlohmann::json AssistantActionExecutor::normalized_set_config_options_from_action(const nlohmann::json& action)
{
    nlohmann::json work = action;
    AssistantConfigApply::coalesce_options(work);
    if (!work.contains("options") || !work["options"].is_object())
        return nlohmann::json::object();
    nlohmann::json options = work["options"];
    AssistantConfigApply::normalize_options(options);
    return options;
}

std::vector<std::string> AssistantActionExecutor::verify_set_config_applied(const nlohmann::json& action,
                                                                          const DynamicPrintConfig* live_cfg)
{
    // The preset the action was written to, not the joined config of all filaments.
    const DynamicPrintConfig* live = live_cfg ? live_cfg : config_target(action).cfg;
    return live ? AssistantConfigApply::mismatches(*live, action) : std::vector<std::string>{};
}

nlohmann::json AssistantActionExecutor::config_digest_for_set_config_actions(const nlohmann::json& root,
                                                                          const std::string& /*user_goal_hint*/)
{
    nlohmann::json out = nlohmann::json::object();
    auto*          bundle = wxGetApp().preset_bundle;
    if (!bundle)
        return out;

    if (root.contains("actions") && root["actions"].is_array()) {
        for (const auto& action : root["actions"]) {
            if (!action.is_object() || AssistantJson::str(action, "type") != "set_config")
                continue;
            const DynamicPrintConfig* cfg = config_target(action).cfg;
            const nlohmann::json options = normalized_set_config_options_from_action(action);
            for (auto it = options.begin(); cfg && it != options.end(); ++it)
                if (cfg->has(it.key()))
                    out[it.key()] = cfg->opt_serialize(it.key());
        }
    }
    if (!out.empty())
        return out;

    for (const char* key : {"layer_height", "sparse_infill_density", "enable_support", "brim_width", "outer_wall_speed"})
        if (bundle->prints.get_edited_preset().config.has(key))
            out[key] = bundle->prints.get_edited_preset().config.opt_serialize(key);
    const DynamicPrintConfig& filament = bundle->filaments.get_edited_preset().config;
    for (const char* key : {"filament_retraction_length", "nozzle_temperature"})
        if (filament.has(key))
            out[key] = filament.opt_serialize(key);
    return out;
}

}} // namespace
