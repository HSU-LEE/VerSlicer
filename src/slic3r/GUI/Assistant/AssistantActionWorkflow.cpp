#include "AssistantActionWorkflow.hpp"
#include "AiCatalog.hpp"

#include "AssistantActionExecutor.hpp"
#include "AssistantExecutionPolicy.hpp"
#include "AssistantJsonUtil.hpp"
#include "AssistantPresetPick.hpp"
#include "AssistantReviewDialog.hpp"
#include "AssistantSettingDescriptions.hpp"
#include "AssistantTelemetry.hpp"
#include "AssistantTransformMath.hpp"

#include "../BambuSmartPrint/BambuSmartPrintService.hpp"
#include "AssistantToolRegistry.hpp"
#include "../AICoach/AIGuiOrchestrator.hpp"
#include "../I18N.hpp"
#include "../GUI_App.hpp"
#include "../Plater.hpp"

#include "libslic3r/PresetBundle.hpp"
#include "libslic3r/libslic3r.h"

#include <boost/algorithm/string.hpp>
#include <boost/format.hpp>
#include <sstream>

namespace Slic3r { namespace GUI {

class Plater;

namespace {

wxWindow* dialog_parent(wxWindow* preferred)
{
    if (preferred)
        return preferred;
    return wxGetApp().GetTopWindow();
}

static bool ui_prefers_korean()
{
    const wxString code = wxGetApp().current_language_code();
    wxString       lang = code.BeforeFirst('_').BeforeFirst('-').Lower();
    if (lang == wxString("ko"))
        return true;
    lang = wxGetApp().current_language_code_safe().BeforeFirst('_').Lower();
    return lang == wxString("ko");
}

static bool is_readonly_action(const std::string& type)
{
    return AssistantToolRegistry::category_for(type) == AssistantToolCategory::Readonly;
}

static bool is_dangerous_action(const std::string& type)
{
    return AssistantToolRegistry::category_for(type) == AssistantToolCategory::Dangerous;
}

static bool is_workflow_only_action(const std::string& type)
{
    return type == "slice" || type == "ui_select_tab" || type == "menu_item" || type == "add_model"
        || type == "makerworld_search" || type == "makerworld_find_and_print" || type == "import_makerworld"
        || type == "open_smart_print" || type == "open_setup"
        || type == "export_gcode" || type == "rollback_apply"
        || type == "get_state" || type == "list_objects" || type == "select_object"
        || type == "add_plate" || type == "delete_plate" || type == "select_plate"
        || type == "open_calibration" || type == "run_smart_print" || type == "select_preset"
        // Gated by the user's one-time printer-control consent instead of a review dialog.
        || type == "printer_control" || type == "camera_watch"
        // Records the user's own words about a print; changes no setting now.
        || type == "report_print_result";
}

static bool is_geometry_action(const std::string& type)
{
    return type == "rotate" || type == "translate" || type == "scale" || type == "clone_selection"
        || type == "arrange" || type == "arrange_objects" || type == "split_object" || type == "delete_selection"
        || type == "repair_mesh" || type == "mirror_mesh";
}

std::string describe_action(const nlohmann::json& action, bool ko)
{
    if (!action.is_object() || !action.contains("type"))
        return "unknown";
    const std::string type = action.value("type", "");
    if (type == "set_config" && action.contains("options") && action["options"].is_object()) {
        std::ostringstream oss;
        const std::string preset = action.value("preset", "print");
        oss << preset << ": ";
        bool first = true;
        for (auto it = action["options"].begin(); it != action["options"].end(); ++it) {
            if (!first)
                oss << ", ";
            first = false;
            oss << it.key() << " = ";
            if (it.value().is_string())
                oss << it.value().get<std::string>();
            else
                oss << it.value().dump();
        }
        return oss.str();
    }
    const auto number = [&action](const char* key, double def) { return AssistantJson::number(action, key).value_or(def); };
    if (type == "rotate") {
        return (boost::format(ai_catalog_text("rotate selection (deg %s, %s, %s)"))
                % number("x", 0.0) % number("y", 0.0) % number("z", 0.0)).str();
    }
    if (type == "translate") {
        return (boost::format(ai_catalog_text("move selection (%s, %s, %s) mm"))
                % number("x", 0.0) % number("y", 0.0) % number("z", 0.0)).str();
    }
    if (type == "scale") {
        const AssistantTransformMath::ScaleFactors f = AssistantTransformMath::scale_factors(action);
        return f.x == f.y && f.y == f.z
            ? (boost::format(ai_catalog_text("scale selection (factor %s)")) % f.x).str()
            : (boost::format(ai_catalog_text("stretch the model (x%s, x%s, x%s)")) % f.x % f.y % f.z).str();
    }
    if (type == "repair_mesh")
        return ai_catalog_text("repair mesh");
    if (type == "mirror_mesh")
        return ai_catalog_text("mirror model");
    if (type == "clone_selection")
        return ai_catalog_text("copy (duplicate) selection");
    if (type == "arrange")
        return ai_catalog_text("auto-arrange objects on plate");
    if (type == "arrange_objects")
        return ai_catalog_text("arrange by object");
    if (type == "split_object")
        return ai_catalog_text("split to objects");
    if (type == "add_plate")
        return ai_catalog_text("add build plate");
    if (type == "slice")
        return AssistantJson::str(action, "scope") == "all" ? ai_catalog_text("slice all plates")
                                                        : ai_catalog_text("slice current plate");
    if (type == "ui_select_tab") {
        const std::string tab = action.value("tab", "");
        if (tab == "prepare") return ai_catalog_text("switch tab: Prepare");
        if (tab == "preview") return ai_catalog_text("switch tab: Preview");
        if (tab == "monitor") return ai_catalog_text("switch tab: Device");
        if (tab == "smart_print") return ai_catalog_text("switch tab: Smart Print");
        return "switch tab: " + tab;
    }
    if (type == "menu_item")
        return action.value("menu", "") + " → " + action.value("item", "");
    if (type == "add_model")
        return (boost::format(ai_catalog_text("import model: %s")) % action.value("path", "")).str();
    return type;
}

/** What an action that needs the user's approval will do, in full. Empty for the others. */
wxString describe_dangerous(const nlohmann::json& action)
{
    const std::string type   = AssistantJson::str(action, "type");
    auto*             bundle = wxGetApp().preset_bundle;
    Plater*           plater = wxGetApp().plater();
    if (type == "delete_selection") {
        const std::string names = AssistantActionExecutor::describe_target(action);
        return names.empty() ? _L("Delete the selected models.")
                             : wxString::Format(_L("Delete from the plate: %s"), wxString::FromUTF8(names));
    }
    if (type == "delete_plate")
        return plater ? wxString::Format(_L("Delete plate %d."), plater->get_partplate_list().get_curr_plate_index() + 1) : wxString();
    if (type == "export_gcode")
        return _L("Export the G-code. You choose where to save it.");
    if (type == "save_project")
        return _L("Save the project.");
    if (type == "select_preset" && bundle) {
        const std::string kind = AssistantJson::str(action, "preset", "print");
        PresetCollection& presets = assistant_preset_collection(*bundle, kind);
        if (kind == "filament" && bundle->filament_presets.size() > 1) {
            // Only this filament's choice changes; the preset open for editing stays as it is.
            const size_t index = static_cast<size_t>(std::max(0.0, AssistantJson::number(action, "filament_index").value_or(0.0)));
            if (index < bundle->filament_presets.size())
                return wxString::Format(_L("Switch filament %d from the preset \"%s\" to \"%s\"."), static_cast<int>(index) + 1,
                                        wxString::FromUTF8(bundle->filament_presets[index]),
                                        wxString::FromUTF8(AssistantJson::str(action, "name")));
        }
        wxString line = wxString::Format(_L("Switch from the preset \"%s\" to \"%s\"."),
                                         wxString::FromUTF8(presets.get_edited_preset().name),
                                         wxString::FromUTF8(AssistantJson::str(action, "name")));
        // The switch does not ask again, so say here what is lost.
        wxString lost;
        for (PresetCollection* c : {static_cast<PresetCollection*>(&bundle->prints), static_cast<PresetCollection*>(&bundle->filaments),
                                    static_cast<PresetCollection*>(&bundle->printers)})
            if (c->current_is_dirty() && (c == &presets || kind == "printer" || (kind == "print" && c == &bundle->filaments)))
                lost << (lost.empty() ? "" : ", ") << wxString::FromUTF8(c->get_edited_preset().name);
        if (!lost.empty())
            line << " " << wxString::Format(_L("Unsaved changes in %s will be lost."), lost);
        return line;
    }
    return {};
}

AssistantReviewContent build_review_content(const nlohmann::json& root)
{
    const bool             ko = ui_prefers_korean();
    AssistantReviewContent content;
    content.message = wxString::FromUTF8(AssistantJson::str(root, "message"));

    std::vector<BambuSmartPrint::SettingChange> changes;
    const bool several_filaments = wxGetApp().preset_bundle && wxGetApp().preset_bundle->filament_presets.size() > 1;
    for (const AssistantConfigChange& ch : AssistantActionExecutor::preview_config_changes(root)) {
        std::string line = AssistantSettingDescriptions::setting_label(ch.key, ko) + ": "
            + AssistantSettingDescriptions::format_value(ch.key, ch.old_value, ko) + " → "
            + AssistantSettingDescriptions::format_value(ch.key, ch.new_value, ko);
        if (ch.preset == "filament" && several_filaments)
            line += " (" + ch.preset_name + ")";
        content.settings.push_back(wxString::FromUTF8(line));
        changes.push_back({ch.key, ch.old_value, ch.new_value, {}});
    }
    for (const std::string& effect : AssistantSettingDescriptions::expected_effects(changes, ko))
        content.effects.push_back(wxString::FromUTF8(effect));

    for (const auto& action : root["actions"]) {
        const std::string type = action.is_object() ? AssistantJson::str(action, "type") : std::string();
        if (type.empty() || type == "set_config" || is_readonly_action(type) || type == "select_object")
            continue;
        if (is_dangerous_action(type)) {
            const wxString line = describe_dangerous(action);
            content.important.push_back(line.empty() ? wxString::FromUTF8(describe_action(action, ko)) : line);
            continue;
        }
        content.other.push_back(wxString::FromUTF8(describe_action(action, ko)));
        if (type == "slice")
            content.slices = true;
    }
    return content;
}

DynamicPrintConfig simulate_proposed_config_inner(const DynamicPrintConfig& before, const nlohmann::json& root)
{
    DynamicPrintConfig proposed = before;
    AssistantActionExecutor::apply_set_config_actions_to_config(proposed, root);
    return proposed;
}

static bool root_has_set_config(const nlohmann::json& root)
{
    if (!root.contains("actions") || !root["actions"].is_array())
        return false;
    for (const auto& a : root["actions"]) {
        if (a.is_object() && a.value("type", "") == "set_config")
            return true;
    }
    return false;
}

static bool is_inline_chat_apply(const nlohmann::json& root)
{
    if (root_has_set_config(root))
        return false;
    if (!root.contains("actions") || !root["actions"].is_array() || root["actions"].empty())
        return false;
    for (const auto& a : root["actions"]) {
        if (!a.is_object())
            continue;
        const std::string type = a.value("type", "");
        if (is_dangerous_action(type))
            return false;
        if (!is_readonly_action(type) && !is_geometry_action(type) && !is_workflow_only_action(type))
            return false;
    }
    return true;
}

} // namespace

AssistantWorkflowRun AssistantActionWorkflow::execute_with_policy(const nlohmann::json& root, wxWindow* parent,
                                                            AssistantExecutionPolicy policy)
{
    if (!has_executable_actions(root)) {
        AssistantWorkflowRun run;
        run.results = AssistantActionExecutor::execute(root);
        return run;
    }
    if (policy == AssistantExecutionPolicy::ConfirmAlways)
        return confirm_and_execute(root, parent);
    if (is_inline_chat_apply(root))
        return execute_inline(root, parent);
    return confirm_and_execute(root, parent);
}

bool AssistantActionWorkflow::has_executable_actions(const nlohmann::json& root)
{
    return root.contains("actions") && root["actions"].is_array() && !root["actions"].empty();
}

DynamicPrintConfig AssistantActionWorkflow::simulate_proposed_config(const DynamicPrintConfig& before,
                                                                const nlohmann::json& root)
{
    return simulate_proposed_config_inner(before, root);
}

AssistantWorkflowRun AssistantActionWorkflow::execute_inline(const nlohmann::json& root, wxWindow* parent)
{
    (void) parent;
    AssistantWorkflowRun run;
    if (Plater* plater = wxGetApp().plater())
        BambuSmartPrintService::instance().update_plate_assessment_data(plater);
    run.results = AssistantActionExecutor::execute(root);
    AssistantTelemetry::workflow_finished(!run.results.empty(), false, false, static_cast<int>(run.results.size()));
    return run;
}

AssistantWorkflowRun AssistantActionWorkflow::confirm_and_execute(const nlohmann::json& root, wxWindow* parent)
{
    AssistantWorkflowRun run;
    if (!has_executable_actions(root)) {
        run.results = AssistantActionExecutor::execute(root);
        return run;
    }

    if (is_inline_chat_apply(root))
        return execute_inline(root, parent);

    // Without a window to review in, refuse rather than apply unreviewed changes.
    wxWindow* dlg_parent = dialog_parent(parent);
    if (!dlg_parent) {
        run.cancelled = true;
        AssistantTelemetry::workflow_finished(false, true, false, 0);
        return run;
    }

    Plater* plater = wxGetApp().plater();
    if (plater)
        BambuSmartPrintService::instance().update_plate_assessment_data(plater);

    const AssistantReviewContent content = build_review_content(root);
    // Nothing would change ("already 30%"): there is nothing to ask.
    if (content.settings.empty() && content.important.empty())
        return execute_inline(root, parent);

    AIGuiOrchestrator::instance().on_chat_apply_begin();
    try {
        AssistantReviewDialog dlg(dlg_parent, content);
        if (dlg.ShowModal() != wxID_OK) {
            run.cancelled = true;
            AIGuiOrchestrator::instance().on_chat_apply_end(false);
            AssistantTelemetry::workflow_finished(false, true, false, 0);
            return run;
        }

        run.results = AssistantActionExecutor::execute(root);
        AIGuiOrchestrator::instance().on_chat_apply_end(true, root);
        AssistantTelemetry::workflow_finished(true, false, false, static_cast<int>(run.results.size()));
        return run;
    } catch (const std::exception&) {
        run.cancelled = true;
        AIGuiOrchestrator::instance().on_chat_apply_end(false);
        AssistantTelemetry::workflow_finished(false, true, false, 0);
        throw;
    }
}

}} // namespace
