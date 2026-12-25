#include "../BambuConnect.hpp"
#include "BambuSmartPrintService.hpp"
#include "../UiDispatch.hpp"
#include "BambuSmartPrintPanel.hpp"
#include "FirstPrintExperience.hpp"
#include "PrintFeedbackPrompt.hpp"
#include "PrintReadinessGate.hpp"
#include "SlicePilotNetworkSetup.hpp"
#include "SlicePilotOnboardingCoordinator.hpp"
#include "SlicePilotOnboardingFunnel.hpp"
#include "PrintPlannerGui.hpp"
#include "SlicePilotSetupHub.hpp"
#include "libslic3r/BambuSmartPrint/PrintGoalSession.hpp"
#include "libslic3r/BambuSmartPrint/PrintPlanner.hpp"
#include "SlicePilotSimpleLayout.hpp"
#include "libslic3r/BambuSmartPrint/BambuErrorCatalog.hpp"
#include "BambuSmartPrintCompareDialog.hpp"
#include "BambuSmartPrintWorkflowDialog.hpp"
#include "BambuSmartPrintHistoryDialog.hpp"
#include "BambuSmartPrintPrivacyDialog.hpp"
#include "BambuSmartPrintBatchDialog.hpp"

#include "../GUI_App.hpp"
#include "../AICoach/AICoachController.hpp"
#include "../AICoach/AIGuiOrchestrator.hpp"
#include "../MainFrame.hpp" // EVT_UPDATE_MACHINE_LIST
#include "../Plater.hpp"
#include "../Tab.hpp"
#include "../PartPlate.hpp"
#include "../DeviceManager.hpp"
#include "../DeviceCore/DevManager.h"
#include "../DeviceCore/DevHMS.h"
#include "../DeviceCore/DevBed.h"
#include "../DeviceCore/DevConfigUtil.h"
#include "../DeviceCore/DevExtruderSystem.h"
#include "../DeviceCore/DevFilaSystem.h"
#include "../DeviceCore/DevDefs.h"
#include "../I18N.hpp"
#include "../GUI.hpp"
#include "../HMS.hpp"

#include "slic3r/Utils/ICloudServiceAgent.hpp"
#include "slic3r/Utils/NetworkAgent.hpp"

#include "libslic3r/BambuSmartPrint/AutoSettingsEngine.hpp"
#include "libslic3r/BambuSmartPrint/MeshGeometryAnalyzer.hpp"
#include "libslic3r/BambuSmartPrint/MeshAnalysisCache.hpp"
#include "libslic3r/BambuSmartPrint/ConfigSnapshot.hpp"
#include "libslic3r/BambuSmartPrint/FailureDatabase.hpp"
#include "libslic3r/BambuSmartPrint/FailureAnalyzer.hpp"
#include "libslic3r/BambuSmartPrint/SettingsOptimizer.hpp"
#include "libslic3r/BambuSmartPrint/SuccessPredictor.hpp"
#include "libslic3r/BambuSmartPrint/PrintReadinessEngine.hpp"
#include "libslic3r/BambuSmartPrint/PlateBatchPlanner.hpp"
#include "libslic3r/BambuSmartPrint/SmartPrintReportExporter.hpp"
#include "libslic3r/BambuSmartPrint/PrinterLearningStore.hpp"
#include "libslic3r/BambuSmartPrint/PrintFeedback.hpp"
#include "libslic3r/BambuSmartPrint/SliceGeometryAnalyzer.hpp"
#include "libslic3r/BambuSmartPrint/BambuSmartPrintPaths.hpp"
#include "libslic3r/BambuSmartPrint/SafeModeGuard.hpp"
#include "libslic3r/BambuSmartPrint/ConfigOptionRead.hpp"
#include "libslic3r/BambuSmartPrint/ConfigVersionStack.hpp"
#include "libslic3r/BambuSmartPrint/FailureLogBundle.hpp"
#include "libslic3r/BambuSmartPrint/MaterialAdvisor.hpp"
#include "libslic3r/BambuSmartPrint/OrcaProfileMapper.hpp"
#include "SmartPrintOrchestrator.hpp"
#include "BambuSmartPrintUi.hpp"
#include <nlohmann/json.hpp>
#include "libslic3r/Print.hpp"
#include "libslic3r/PresetBundle.hpp"
#include "libslic3r/Model.hpp"
#include "libslic3r/SlicePilot/SlicePilotRestrictions.hpp"
#include "libslic3r/libslic3r.h"

#include <wx/msgdlg.h>
#include <wx/filedlg.h>
#include <algorithm>
#include <boost/algorithm/string/predicate.hpp>
#include <boost/format.hpp>
#include <chrono>
#include <atomic>
#include <set>
#include <boost/log/trivial.hpp>
#include "../NotificationManager.hpp"

namespace Slic3r { namespace GUI {

namespace {

bool is_print_object_config_key(const std::string& key)
{
    static const DynamicPrintConfig object_keys = [] {
        DynamicPrintConfig cfg;
        cfg.apply(PrintObjectConfig::defaults());
        return cfg;
    }();
    return object_keys.has(key);
}

std::string selected_printer_id()
{
    if (DeviceManager* dm = wxGetApp().getDeviceManager())
        if (MachineObject* sel = dm->get_selected_machine())
            return sel->get_dev_id();
    return "local";
}

// 0-based position in the project of the filament whose preset is being edited; -1 if it is not used.
int edited_filament_index(const PresetBundle& bundle)
{
    const auto& names = bundle.filament_presets;
    if (names.size() <= 1)
        return 0;
    const auto it = std::find(names.begin(), names.end(), bundle.filaments.get_selected_preset_name());
    return it == names.end() ? -1 : int(it - names.begin());
}

// The edited preset a scope of ConfigVersionChange stands for.
Preset* edited_preset(PresetBundle& bundle, const std::string& scope)
{
    if (scope == "print")
        return &bundle.prints.get_edited_preset();
    if (scope == "filament")
        return &bundle.filaments.get_edited_preset();
    return scope == "printer" ? &bundle.printers.get_edited_preset() : nullptr;
}

const PresetCollection* preset_collection(const PresetBundle& bundle, const std::string& scope)
{
    if (scope == "print")
        return &bundle.prints;
    if (scope == "filament")
        return &bundle.filaments;
    return scope == "printer" ? static_cast<const PresetCollection*>(&bundle.printers) : nullptr;
}

constexpr const char* PRESET_SCOPES[] = { "print", "filament", "printer" };

// Everything a set of written settings touched, and how to put it back.
struct WrittenSettings
{
    std::vector<BambuSmartPrint::ConfigVersionChange> undo; // the values before
    std::set<std::string>                             keys;
    std::vector<std::string>                          skipped;
    std::vector<size_t>                               object_idxs;

    void add(const std::string& scope, const std::string& preset, const std::string& key, bool was_set,
             const std::string& old_value, size_t object_id = 0)
    {
        BambuSmartPrint::ConfigVersionChange c;
        c.key       = key;
        c.scope     = scope;
        c.preset    = preset;
        c.object_id = object_id;
        c.was_set   = was_set;
        c.old_value = old_value;
        undo.push_back(std::move(c));
        keys.insert(key);
    }
    bool touched(const std::string& scope) const
    {
        return std::any_of(undo.begin(), undo.end(), [&scope](const auto& c) { return c.scope == scope; });
    }
};

// Write one changed setting of a full config where it belongs: plate, preset, or the objects on the plate.
void write_setting(Plater* plater, PartPlate* plate, PresetBundle& bundle, const BambuSmartPrint::SettingChange& ch,
                   const DynamicPrintConfig& before, const DynamicPrintConfig& after, WrittenSettings& out)
{
    if (plate->config()->has(ch.key)) {
        const std::string old = plate->config()->opt_serialize(ch.key);
        plate->config()->set_deserialize_strict(ch.key, ch.new_value);
        out.add("plate", "", ch.key, true, old);
        return;
    }
    for (const char* scope : PRESET_SCOPES) {
        Preset* preset = edited_preset(bundle, scope);
        if (!preset->config.has(ch.key))
            continue;
        const std::string old = preset->config.opt_serialize(ch.key);
        if (scope == std::string("filament")) {
            const int idx = edited_filament_index(bundle);
            if (idx < 0 || !BambuSmartPrint::config_set_filament_option(preset->config, before, after, ch.key, size_t(idx),
                                                                         std::max<size_t>(1, bundle.filament_presets.size())))
                break;
        } else
            preset->config.set_deserialize_strict(ch.key, ch.new_value);
        out.add(scope, preset->name, ch.key, true, old);
        return;
    }
    bool written = false;
    if (is_print_object_config_key(ch.key)) {
        const std::vector<ModelObject*> plate_objects = plate->get_objects_on_this_plate();
        for (size_t idx = 0; idx < plater->model().objects.size(); ++idx) {
            ModelObject* obj = plater->model().objects[idx];
            if (!obj || std::find(plate_objects.begin(), plate_objects.end(), obj) == plate_objects.end())
                continue;
            DynamicPrintConfig obj_cfg = obj->config.get();
            const bool         was_set = obj_cfg.has(ch.key);
            const std::string  old     = was_set ? obj_cfg.opt_serialize(ch.key) : std::string();
            obj_cfg.set_deserialize_strict(ch.key, ch.new_value);
            obj->config.assign_config(obj_cfg);
            out.add("object", "", ch.key, was_set, old, obj->id().id);
            out.object_idxs.push_back(idx);
            written = true;
        }
    }
    if (!written)
        out.skipped.push_back(ch.key);
}

// Tell the tabs, the object list and the plater about written settings.
void publish_settings(Plater* plater, PresetBundle& bundle, const WrittenSettings& w, bool trigger_reslice)
{
    const std::pair<const char*, Preset::Type> tabs[] = { { "print", Preset::TYPE_PRINT },
        { "filament", Preset::TYPE_FILAMENT }, { "printer", Preset::TYPE_PRINTER } };
    for (const auto& [scope, type] : tabs)
        if (w.touched(scope))
            if (Tab* tab = wxGetApp().get_tab(type)) {
                tab->update_dirty();
                tab->reload_config();
            }
    if (!w.object_idxs.empty())
        plater->changed_objects(w.object_idxs);
    plater->on_config_change(bundle.full_config(false));
    if (trigger_reslice)
        plater->reslice();
    else
        plater->update();
}

// Put the values of an undo entry back. Presets that are not selected now cannot be edited: their names go
// to other_presets (only if they still exist).
WrittenSettings restore_entry(Plater* plater, PartPlate* plate, PresetBundle& bundle,
                              const BambuSmartPrint::ConfigVersionEntry& entry, std::set<std::string>& other_presets)
{
    WrittenSettings out;
    for (const BambuSmartPrint::ConfigVersionChange& c : entry.changes) {
        try {
            auto restore = [&c](DynamicPrintConfig& cfg) {
                if (c.was_set ? cfg.has(c.key) && cfg.opt_serialize(c.key) == c.old_value : !cfg.has(c.key))
                    return false;
                if (c.was_set)
                    cfg.set_deserialize_strict(c.key, c.old_value);
                else
                    cfg.erase(c.key);
                return true;
            };
            if (Preset* preset = edited_preset(bundle, c.scope)) {
                if (preset->name != c.preset) {
                    if (preset_collection(bundle, c.scope)->find_preset(c.preset) != nullptr)
                        other_presets.insert(c.preset);
                } else if (restore(preset->config))
                    out.add(c.scope, c.preset, c.key, true, c.old_value);
            } else if (c.scope == "plate") {
                if (plate->get_index() == entry.plate_index && restore(*plate->config()))
                    out.add(c.scope, "", c.key, true, c.old_value);
            } else if (c.scope == "object") {
                for (size_t idx = 0; idx < plater->model().objects.size(); ++idx) {
                    ModelObject* obj = plater->model().objects[idx];
                    if (!obj || obj->id().id != c.object_id)
                        continue;
                    DynamicPrintConfig cfg = obj->config.get();
                    if (restore(cfg)) {
                        obj->config.assign_config(cfg);
                        out.add(c.scope, "", c.key, true, c.old_value, c.object_id);
                        out.object_idxs.push_back(idx);
                    }
                }
            }
        } catch (const std::exception& ex) {
            BOOST_LOG_TRIVIAL(warning) << "BambuSmartPrint undo: " << c.key << ": " << ex.what();
        }
    }
    if (!entry.changes.empty() || entry.config.empty())
        return out;

    // An entry that holds a whole config (the assistant stores these): it names the presets it was made of.
    // Only presets that are still selected are restored, so another preset is never overwritten with it.
    static const std::set<std::string> not_settings = { "inherits", "compatible_printers", "compatible_prints",
        "compatible_printers_condition", "compatible_prints_condition", "print_settings_id", "filament_settings_id",
        "printer_settings_id", "filament_ids", "filament_self_index" };
    const DynamicPrintConfig now = bundle.full_config(false);
    std::set<std::string>    same_scopes;
    for (const char* scope : PRESET_SCOPES) {
        const std::string id_key = std::string(scope) + "_settings_id";
        if (!entry.config.has(id_key) || !now.has(id_key))
            continue;
        if (entry.config.opt_serialize(id_key) == now.opt_serialize(id_key))
            same_scopes.insert(scope);
        else {
            const auto* list = entry.config.option<ConfigOptionStrings>(id_key);
            const auto* one  = entry.config.option<ConfigOptionString>(id_key);
            const std::string selected = edited_preset(bundle, scope)->name;
            for (const std::string& was : list ? list->values : std::vector<std::string>{ one ? one->value : "" })
                if (was != selected && preset_collection(bundle, scope)->find_preset(was) != nullptr)
                    other_presets.insert(was);
        }
    }
    for (const BambuSmartPrint::SettingChange& ch : BambuSmartPrint::ConfigSnapshot::diff(now, entry.config)) {
        if (not_settings.count(ch.key) || !entry.config.has(ch.key) || plate->config()->has(ch.key))
            continue;
        for (const char* scope : PRESET_SCOPES) {
            Preset* preset = edited_preset(bundle, scope);
            if (!preset->config.has(ch.key))
                continue;
            if (!same_scopes.count(scope))
                break;
            try {
                const std::string old = preset->config.opt_serialize(ch.key);
                if (scope == std::string("filament")) {
                    const int idx = edited_filament_index(bundle);
                    if (idx < 0 || !BambuSmartPrint::config_set_filament_option(preset->config, now, entry.config, ch.key,
                                       size_t(idx), std::max<size_t>(1, bundle.filament_presets.size())))
                        break;
                } else
                    preset->config.set_deserialize_strict(ch.key, ch.new_value);
                out.add(scope, preset->name, ch.key, true, old);
            } catch (const std::exception& ex) {
                BOOST_LOG_TRIVIAL(warning) << "BambuSmartPrint undo: " << ch.key << ": " << ex.what();
            }
            break;
        }
    }
    return out;
}

// Family of the filament the selected printer has loaded. When one of the loaded spools fits the preset that
// family is returned, so only a printer without any matching spool counts as a mismatch. Empty = unknown.
std::string loaded_filament_family(const PresetBundle& bundle, const std::string& preset_family)
{
    using BambuSmartPrint::MaterialAdvisor;
    DeviceManager* dm  = wxGetApp().getDeviceManager();
    MachineObject* obj = dm ? dm->get_selected_machine() : nullptr;
    if (!obj || bundle.filament_presets.size() != 1)
        return {};

    std::vector<std::string> loaded;
    auto add = [&loaded](const DevAmsTray* tray) {
        if (tray)
            if (const std::string family = MaterialAdvisor::family_of(tray->m_fila_type); !family.empty())
                loaded.push_back(family);
    };
    for (const DevAmsTray& tray : obj->vt_slot)
        add(&tray);
    if (obj->GetFilaSystem())
        for (const auto& ams : obj->GetFilaSystem()->GetAmsList())
            if (ams.second)
                for (const auto& tray : ams.second->GetTrays())
                    if (tray.second && tray.second->is_exists)
                        add(tray.second);
    if (loaded.empty())
        return {};
    return std::find(loaded.begin(), loaded.end(), preset_family) != loaded.end() ? preset_family : loaded.front();
}

struct PreparedPlateWorkflow {
    DynamicPrintConfig              base;
    DynamicPrintConfig              proposed;
    std::string                     printer_id;
    std::string                     filament_name;
    BambuSmartPrint::AutoSettingsResult auto_result;
    BambuSmartPrint::SuccessPrediction  prediction;
    BambuSmartPrint::ModelAnalysis      mesh;
    size_t                          change_count{ 0 };
};

bool prepare_plate_workflow(Plater* plater, PresetBundle* bundle, PreparedPlateWorkflow& out)
{
    if (!plater || !bundle)
        return false;

    out.base = bundle->full_config();
    if (PartPlate* plate = plater->get_partplate_list().get_curr_plate())
        out.base.apply(*plate->config());

    out.printer_id = selected_printer_id();

    const BambuSmartPrint::PrinterLearningProfile learning =
        BambuSmartPrint::PrinterLearningStore::instance().get_profile(out.printer_id);

    std::vector<ModelObject*> plate_objects;
    PartPlate* plate = plater->get_partplate_list().get_curr_plate();
    if (plate)
        plate_objects = plate->get_objects_on_this_plate();
    if (plate_objects.empty())
        return false;

    out.mesh = BambuSmartPrint::MeshGeometryAnalyzer::analyze_objects(plate_objects, out.base);
    out.mesh.loaded_material = loaded_filament_family(*bundle, BambuSmartPrint::MaterialAdvisor::detect_filament_family(out.base));
    const BambuSmartPrint::SliceAnalysis* slice_ptr = nullptr;
    const BambuSmartPrint::SliceAnalysis& slice_analysis =
        BambuSmartPrintService::instance().last_slice_analysis();
    if (slice_analysis.valid)
        slice_ptr = &slice_analysis;
    out.auto_result = BambuSmartPrint::AutoSettingsEngine::suggest_settings_for_objects(
        plate_objects, out.base, &learning, slice_ptr); // applies what was learned, too
    out.proposed = out.auto_result.config_delta;
    out.filament_name = BambuSmartPrint::AutoSettingsEngine::suggest_filament_preset_name(*bundle, out.mesh);
    out.prediction = BambuSmartPrint::SuccessPredictor::predict(
        out.printer_id, out.mesh, out.proposed, learning, slice_ptr);
    out.change_count = BambuSmartPrint::ConfigSnapshot::diff(out.base, out.proposed).size();

    // Say why a learned adjustment is there, so the review shows "the first
    // layer came loose 2 times" next to the slower first layer.
    for (BambuSmartPrint::SettingChange& ch : out.auto_result.changes) {
        if (ch.reason.find("Learn") == std::string::npos)
            continue;
        if (const std::string why = BambuSmartPrint::PrintFeedback::reason_for(learning, ch.key); !why.empty())
            ch.reason += "; " + (boost::format(_u8L("Learned from this printer: %1%.")) % why).str();
    }
    return true;
}

static BambuSmartPrint::ReadinessReport readiness_from_prep(const PreparedPlateWorkflow& prep,
                                                            const BambuSmartPrint::SliceAnalysis* slice)
{
    const BambuSmartPrint::PrinterLearningProfile learning =
        BambuSmartPrint::PrinterLearningStore::instance().get_profile(prep.printer_id);
    return BambuSmartPrint::PrintReadinessEngine::evaluate(
        prep.mesh, prep.proposed, learning, prep.prediction, slice, prep.change_count);
}

SmartPrintWorkflowContent workflow_content_from(const PreparedPlateWorkflow& prep,
                                                const BambuSmartPrint::ReadinessReport& readiness)
{
    SmartPrintWorkflowContent content;
    content.suggested_material = readiness.filament_mismatch ? prep.mesh.loaded_material : prep.mesh.suggested_material;
    content.prediction_summary = prep.prediction.summary;
    content.active_filament    = readiness.active_filament_hint;
    content.filament_mismatch  = readiness.filament_mismatch;
    content.complexity_score   = prep.mesh.complexity_score;
    content.risk_factors       = prep.prediction.risk_factors;
    content.insights           = readiness.insights;
    content.show_success_gauge = true;
    content.is_failure_workflow = false;

    PrintPlannerGui::enrich_workflow_content(content, prep.auto_result.changes, readiness,
                                             prep.auto_result.summary);
    content.change_count = prep.change_count;
    return content;
}

static bool is_active_print_state(const std::string& state)
{
    return state == "RUNNING" || state == "PAUSE" || state == "PREPARE" || state == "SLICING";
}

static bool is_cancel_terminal_state(const std::string& state)
{
    return state == "CANCEL" || state == "CANCELLED";
}

static bool is_running_print_state(const std::string& state)
{
    return state == "RUNNING" || state == "PREPARE" || state == "SLICING";
}

static DynamicPrintConfig capture_current_plate_config()
{
    DynamicPrintConfig cfg;
    if (wxGetApp().preset_bundle)
        cfg = wxGetApp().preset_bundle->full_config();
    if (Plater* plater = wxGetApp().plater()) {
        if (PartPlate* plate = plater->get_partplate_list().get_curr_plate())
            cfg.apply(*plate->config());
    }
    return cfg;
}

static wxWindow* smart_print_dialog_parent(wxWindow* preferred)
{
    if (preferred)
        return preferred;
    if (Plater* plater = wxGetApp().plater())
        return static_cast<wxWindow*>(plater);
    if (MainFrame* frame = wxGetApp().mainframe)
        return static_cast<wxWindow*>(frame);
    return nullptr;
}

static std::string failure_category_advice(BambuSmartPrint::FailureCategory category)
{
    switch (category) {
    case BambuSmartPrint::FailureCategory::Adhesion:
        return "Bed adhesion issue — check leveling, clean the plate, and use brim";
    case BambuSmartPrint::FailureCategory::Filament:
        return "Filament issue — dry the filament and check the retraction";
    case BambuSmartPrint::FailureCategory::FilamentFeed:
        return "Feeding issue — check the AMS slot, the spool and the filament path";
    case BambuSmartPrint::FailureCategory::Hardware:
        return "Printer issue — print settings do not cause this; check the printer screen";
    case BambuSmartPrint::FailureCategory::Temperature:
        return "Temperature issue — confirm filament type matches the loaded spool";
    case BambuSmartPrint::FailureCategory::Mechanical:
        return "Mechanical issue — check for obstructions and re-run calibration";
    case BambuSmartPrint::FailureCategory::Gcode:
        return "G-code issue — re-slice with Smart Print suggested settings";
    case BambuSmartPrint::FailureCategory::Network:
        return "Connection issue — verify LAN access and printer online status";
    default:
        return "Review the printer HMS panel, then apply suggested fixes below";
    }
}

static SmartPrintWorkflowContent failure_workflow_content(
    const BambuSmartPrint::PrintFailureRecord& record,
    const BambuSmartPrint::AutoSettingsResult& fixes, const DynamicPrintConfig& current)
{
    SmartPrintWorkflowContent content;
    content.summary              = fixes.summary;
    content.diagnosis_title      = record.diagnosis.title;
    content.prediction_summary   = record.diagnosis.description;
    content.diagnosis_confidence = record.diagnosis.confidence;
    content.show_success_gauge   = false;
    content.is_failure_workflow  = true;
    content.change_count = BambuSmartPrint::ConfigSnapshot::diff(
        current, fixes.config_delta).size();
    content.risk_factors.push_back(failure_category_advice(record.diagnosis.category));
    content.diagnosis_uncertain = record.diagnosis.category == BambuSmartPrint::FailureCategory::Unknown
        || record.diagnosis.confidence < 0.7f;
    for (const BambuSmartPrint::SettingChange& fix : record.diagnosis.recommended_fixes) {
        if (!fix.key.empty())
            content.risk_factors.push_back("Suggested: " + fix.key + (fix.reason.empty() ? "" : " — " + fix.reason));
    }
    if (content.diagnosis_uncertain) {
        content.risk_factors.insert(content.risk_factors.begin(),
            "Error code not in catalog — suggestions are general; check the printer HMS panel");
        for (const std::string& code : record.hms_codes) {
            if (!code.empty())
                content.risk_factors.push_back("HMS: " + code);
        }
        if (const int code = record.print_error != 0 ? record.print_error : record.mc_print_error_code; code != 0)
            content.risk_factors.push_back(
                "Error code: " + std::to_string(code)
                + " (use Privacy & data → Add MC error code to improve future diagnosis)");
    }
    if (!record.config_snapshot_verified)
        content.risk_factors.insert(content.risk_factors.begin(),
            "Settings snapshot may not match job start — verify plate settings before applying fixes");
    for (const BambuSmartPrint::SettingChange& ch : fixes.changes)
        content.change_preview.push_back(ch.key + ": " + ch.reason);
    return content;
}

} // namespace

void BambuSmartPrintService::update_plate_assessment_data(Plater* plater)
{
    if (!plater || !wxGetApp().preset_bundle)
        return;

    try {
        PreparedPlateWorkflow prep;
        if (!prepare_plate_workflow(plater, wxGetApp().preset_bundle, prep)) {
            // Nothing on the plate: do not keep showing the model that was there.
            m_last_mesh_analysis = {};
            m_last_baseline      = DynamicPrintConfig();
            m_last_applied       = DynamicPrintConfig();
            m_last_auto_result   = {};
            m_last_prediction    = {};
            m_last_readiness     = {};
            BambuSmartPrint::PrintGoalSession::instance().clear_plan();
            return;
        }

        m_last_mesh_analysis = prep.mesh;
        m_last_baseline      = prep.base;
        m_last_applied       = prep.proposed;
        m_last_auto_result   = prep.auto_result;
        m_last_prediction    = prep.prediction;

        const BambuSmartPrint::PrinterLearningProfile learning =
            BambuSmartPrint::PrinterLearningStore::instance().get_profile(prep.printer_id);
        const BambuSmartPrint::SliceAnalysis& slice = last_slice_analysis();
        m_last_readiness = BambuSmartPrint::PrintReadinessEngine::evaluate(
            prep.mesh, prep.proposed, learning, prep.prediction, slice.valid ? &slice : nullptr, prep.change_count);
        SlicePilotOnboardingFunnel::record_smart_analysis_done();
    } catch (const std::exception& ex) {
        BOOST_LOG_TRIVIAL(error) << "BambuSmartPrint update_plate_assessment_data: " << ex.what();
    } catch (...) {
        BOOST_LOG_TRIVIAL(error) << "BambuSmartPrint update_plate_assessment_data: unknown error";
    }
}

// What is on the current plate, as far as a slice analysis depends on it. Empty when the plate is.
static std::string current_plate_key()
{
    Plater* plater = wxGetApp().plater();
    PartPlate* plate = plater ? plater->get_partplate_list().get_curr_plate() : nullptr;
    if (!plate)
        return {};
    const std::vector<ModelObject*> objects = plate->get_objects_on_this_plate();
    return objects.empty() ? std::string() : BambuSmartPrint::MeshAnalysisCache::instance().cache_key_for_objects(
        objects, DynamicPrintConfig(), plate->get_index());
}

const BambuSmartPrint::SliceAnalysis& BambuSmartPrintService::last_slice_analysis() const
{
    static const BambuSmartPrint::SliceAnalysis none;
    return m_last_slice_analysis.valid && m_last_slice_key == current_plate_key() ? m_last_slice_analysis : none;
}

void BambuSmartPrintService::sync_from_plan(const BambuSmartPrint::PrintPlan& plan)
{
    m_last_mesh_analysis = plan.mesh;
    m_last_baseline      = plan.base_config;
    m_last_applied       = plan.proposed_config;
    m_last_auto_result   = plan.auto_result;
    m_last_prediction    = plan.prediction;
    m_last_readiness     = plan.readiness;
}

BambuSmartPrint::PlateContext BambuSmartPrintService::plate_context_from_cache(Plater* plater) const
{
    BambuSmartPrint::PlateContext ctx;
    ctx.mesh            = m_last_mesh_analysis;
    ctx.readiness       = m_last_readiness;
    ctx.prediction      = m_last_prediction;
    ctx.base_config     = m_last_baseline;
    ctx.proposed_config = m_last_applied;
    ctx.auto_result     = m_last_auto_result;
    ctx.slice           = last_slice_analysis();
    ctx.has_slice       = ctx.slice.valid;
    ctx.has_model       = plater && !plater->model().objects.empty();
    ctx.change_count    = m_last_auto_result.changes.size();
    ctx.filament_name   = m_last_mesh_analysis.suggested_material;
    ctx.printer_id      = selected_printer_id();
    ctx.plate_index     = plater ? plater->get_partplate_list().get_curr_plate_index() : -1;
    return ctx;
}

void BambuSmartPrintService::merge_print_goal(const std::string& user_text)
{
    BambuSmartPrint::PrintGoalSession::instance().merge_user_text(user_text);
}

void BambuSmartPrintService::refresh_from_goal_session(Plater* plater)
{
    if (!plater || !is_enabled())
        return;
    if (!wxGetApp().preset_bundle || !SlicePilot::is_active_printer_bbl(*wxGetApp().preset_bundle))
        return;
    if (plater->model().objects.empty())
        return;

    try {
        update_plate_assessment_data(plater);
        const BambuSmartPrint::PlateContext ctx = plate_context_from_cache(plater);
        auto&                                 session = BambuSmartPrint::PrintGoalSession::instance();
        BambuSmartPrint::PrintPlan            plan    = BambuSmartPrint::PrintPlanner::replan(ctx, session);
        session.set_last_plan(plan);
        sync_from_plan(plan);
        refresh_all_panels();
    } catch (const std::exception& ex) {
        BOOST_LOG_TRIVIAL(error) << "BambuSmartPrint refresh_from_goal_session: " << ex.what();
    } catch (...) {
        BOOST_LOG_TRIVIAL(error) << "BambuSmartPrint refresh_from_goal_session: unknown error";
    }
}

void BambuSmartPrintService::refresh_post_slice_assessment(Plater* plater)
{
    update_plate_assessment_data(plater);
    refresh_all_panels();
}

void BambuSmartPrintService::refresh_plate_snapshot(Plater* plater)
{
    update_plate_assessment_data(plater);
}

static const char* kEnabledKey = "bambu_smart_print_enabled";
static const char* kAutoOnLoadKey = "bambu_smart_print_auto_on_load";
static const char* kAutoLoadModeKey = "bambu_smart_print_auto_load_mode";
static const char* kLearningAutoApplyKey = "bambu_smart_print_learning_auto_apply";
static const char* kSafeModeKey = "bambu_smart_print_safe_mode";

BambuSmartPrintService& BambuSmartPrintService::instance()
{
    static BambuSmartPrintService s;
    return s;
}

bool BambuSmartPrintService::is_enabled()
{
    if (!wxGetApp().app_config)
        return false;
    if (!wxGetApp().app_config->has(kEnabledKey))
        return true;
    return wxGetApp().app_config->get_bool(kEnabledKey);
}

void BambuSmartPrintService::set_enabled(bool enabled)
{
    if (wxGetApp().app_config)
        wxGetApp().app_config->set_bool(kEnabledKey, enabled);
}

BambuSmartPrintService::AutoLoadMode BambuSmartPrintService::auto_load_mode()
{
    if (!wxGetApp().app_config)
        return AutoLoadMode::Notify;
    if (wxGetApp().app_config->has(kAutoLoadModeKey)) {
        try {
            const int v = std::stoi(wxGetApp().app_config->get(kAutoLoadModeKey));
            if (v >= int(AutoLoadMode::Off) && v <= int(AutoLoadMode::FullDialog))
                return static_cast<AutoLoadMode>(v);
        } catch (...) {}
    }
    if (wxGetApp().app_config->has(kAutoOnLoadKey))
        return wxGetApp().app_config->get_bool(kAutoOnLoadKey) ? AutoLoadMode::FullDialog : AutoLoadMode::Off;
    return AutoLoadMode::Notify;
}

void BambuSmartPrintService::set_auto_load_mode(AutoLoadMode mode)
{
    if (!wxGetApp().app_config)
        return;
    wxGetApp().app_config->set(kAutoLoadModeKey, std::to_string(int(mode)));
    wxGetApp().app_config->set_bool(kAutoOnLoadKey, mode != AutoLoadMode::Off);
}

bool BambuSmartPrintService::auto_on_model_load()
{
    return auto_load_mode() != AutoLoadMode::Off;
}

void BambuSmartPrintService::set_auto_on_model_load(bool enabled)
{
    set_auto_load_mode(enabled ? AutoLoadMode::FullDialog : AutoLoadMode::Off);
}

bool BambuSmartPrintService::learning_auto_apply()
{
    if (!wxGetApp().app_config)
        return true;
    if (!wxGetApp().app_config->has(kLearningAutoApplyKey))
        return true;
    return wxGetApp().app_config->get_bool(kLearningAutoApplyKey);
}

void BambuSmartPrintService::set_learning_auto_apply(bool enabled)
{
    if (wxGetApp().app_config)
        wxGetApp().app_config->set_bool(kLearningAutoApplyKey, enabled);
    BambuSmartPrint::PrinterLearningStore::instance().set_auto_apply(enabled);
}

bool BambuSmartPrintService::safe_mode_enabled()
{
    return BambuSmartPrint::SafeModeGuard::is_enabled();
}

void BambuSmartPrintService::set_safe_mode_enabled(bool enabled)
{
    BambuSmartPrint::SafeModeGuard::set_enabled(enabled);
    if (wxGetApp().app_config)
        wxGetApp().app_config->set_bool(kSafeModeKey, enabled);
}

bool BambuSmartPrintService::should_handle(const MachineObject& obj)
{
    if (!is_enabled())
        return false;
    if (!is_bbl_printer_active())
        return false;
    return !obj.get_dev_id().empty();
}

bool BambuSmartPrintService::is_bbl_printer_active()
{
    return wxGetApp().preset_bundle && SlicePilot::is_active_printer_bbl(*wxGetApp().preset_bundle);
}

wxString BambuSmartPrintService::bbl_printer_required_message()
{
    return _L("Smart Print works only with Bambu Lab printer profiles.\n\n"
              "Select a Bambu Lab printer under the printer preset menu. "
              "Other vendor profiles (Prusa, Creality, etc.) are not supported.");
}

void BambuSmartPrintService::notify_storage_save_error(const std::string& detail)
{
    if (m_storage_save_error_notified || detail.empty())
        return;
    m_storage_save_error_notified = true;
    post_to_ui([detail]() {
        wxWindow* parent = wxGetApp().plater();
        wxString msg = wxString::Format(
            _L("Smart Print could not save local data:\n\n%s\n\n"
               "Check disk space and folder permissions. New history may not persist until this is fixed."),
            wxString::FromUTF8(detail));
        show_error(parent, msg);
    });
}

void BambuSmartPrintService::check_smart_print_persistence()
{
    const std::string& db_err = BambuSmartPrint::FailureDatabase::instance().last_save_error();
    if (!db_err.empty()) {
        notify_storage_save_error(db_err);
        return;
    }
    const std::string& learn_err = BambuSmartPrint::PrinterLearningStore::instance().last_save_error();
    if (!learn_err.empty()) {
        notify_storage_save_error(learn_err);
        return;
    }
    m_storage_save_error_notified = false;
}

void BambuSmartPrintService::notify_storage_errors()
{
    wxString msg;
    bool any = false;

    for (const std::string& e : BambuSmartPrint::FailureDatabase::instance().load_error_messages()) {
        msg << "• " << wxString::FromUTF8(e) << "\n";
        any = true;
    }
    if (BambuSmartPrint::PrinterLearningStore::instance().had_load_error()) {
        msg << "• " << _L("Printer learning data could not be loaded (backup created).") << "\n";
        any = true;
    }
    if (!any)
        return;

    wxString full = _L("Smart Print had trouble loading saved data:\n\n");
    full << msg << "\n" << _L("New sessions may start with empty history for affected files.");
    wxMessageBox(full, wxString::Format(_L("%s Smart Print"), SLIC3R_APP_FULL_NAME),
                 wxOK | wxICON_WARNING, wxGetApp().plater());
}

void BambuSmartPrintService::initialize()
{
    if (wxGetApp().app_config) {
        FirstPrintExperience::initialize_defaults(wxGetApp().app_config);
        SlicePilotSimpleLayout::initialize_defaults(wxGetApp().app_config);
        if (!wxGetApp().app_config->has(kEnabledKey))
            wxGetApp().app_config->set_bool(kEnabledKey, true);
        if (!wxGetApp().app_config->has(kAutoLoadModeKey))
            wxGetApp().app_config->set(kAutoLoadModeKey, std::to_string(int(AutoLoadMode::Notify)));
        if (!wxGetApp().app_config->has(kLearningAutoApplyKey))
            wxGetApp().app_config->set_bool(kLearningAutoApplyKey, true);
        if (!wxGetApp().app_config->has(kSafeModeKey))
            wxGetApp().app_config->set_bool(kSafeModeKey, true);
        BambuSmartPrint::SafeModeGuard::set_enabled(wxGetApp().app_config->get_bool(kSafeModeKey));
        const wxString lang = wxGetApp().current_language_code().BeforeFirst('_');
        BambuSmartPrint::BambuErrorCatalog::set_prefer_korean_ui(lang == "ko");
    }

    std::vector<std::string> errors;
    BambuSmartPrint::FailureDatabase::instance().load(&errors);
    BambuSmartPrint::PrinterLearningStore::instance().load(&errors);
    BambuSmartPrint::PrinterLearningStore::instance().set_auto_apply(learning_auto_apply());
    BambuSmartPrint::ConfigVersionStack::instance().load();

    if (BambuSmartPrint::FailureDatabase::instance().had_load_error()
        || BambuSmartPrint::PrinterLearningStore::instance().had_load_error())
        post_to_ui([this]() { notify_storage_errors(); });

    post_to_ui([this]() { scan_bambu_printers_on_network(); });
    SlicePilotOnboardingCoordinator::schedule_post_init();
}

bool BambuSmartPrintService::try_fix_filament_mismatch(Plater* plater)
{
    return PrintReadinessGate::try_fix_filament_mismatch(plater);
}

void BambuSmartPrintService::register_preferences_panel(BambuSmartPrintPanel* panel)
{
    m_preferences_panel = panel;
}

void BambuSmartPrintService::unregister_preferences_panel(BambuSmartPrintPanel* panel)
{
    if (m_preferences_panel == panel)
        m_preferences_panel = nullptr;
}

void BambuSmartPrintService::register_main_panel(BambuSmartPrintPanel* panel)
{
    m_main_panel = panel;
}

void BambuSmartPrintService::unregister_main_panel(BambuSmartPrintPanel* panel)
{
    if (m_main_panel == panel)
        m_main_panel = nullptr;
}

void BambuSmartPrintService::refresh_all_panels()
{
    try {
        if (m_preferences_panel)
            m_preferences_panel->refresh_all();
        if (m_main_panel)
            m_main_panel->refresh_all();
    } catch (const std::exception& ex) {
        BOOST_LOG_TRIVIAL(error) << "BambuSmartPrint refresh_all_panels: " << ex.what();
    } catch (...) {
        BOOST_LOG_TRIVIAL(error) << "BambuSmartPrint refresh_all_panels: unknown error";
    }
}

void BambuSmartPrintService::set_one_click_phase(OneClickPhase phase)
{
    m_one_click_phase = phase;
}

void BambuSmartPrintService::prompt_enable_smart_print(wxWindow* parent)
{
    wxMessageDialog dlg(parent,
        _L("Smart Print is turned off.\n\nEnable it to analyze models, suggest settings, and use one-click Print from Smart Print."),
        _L("Enable Smart Print"),
        wxYES_NO | wxICON_INFORMATION);
    dlg.SetYesNoLabels(_L("Open Smart Print"), _L("Not now"));
    if (dlg.ShowModal() == wxID_YES)
        wxGetApp().open_smart_print();
}

bool BambuSmartPrintService::select_preset(Plater* plater, int type, const std::string& name)
{
    PresetBundle* bundle = wxGetApp().preset_bundle;
    Tab*          tab    = wxGetApp().get_tab(Preset::Type(type));
    if (!plater || !bundle || !tab)
        return false;
    // The tab asks about unsaved changes and keeps the other presets compatible.
    bool selected = false;
    auto select   = [&]() { selected = tab->select_preset(name); };
    if (type == Preset::TYPE_PRINTER)
        plater->update_objects_position_when_select_preset(select); // the bed may have another size
    else
        select();
    if (!selected)
        return false;
    if (type == Preset::TYPE_FILAMENT) {
        bundle->set_filament_preset(0, name);
        plater->sidebar().update_presets(Preset::TYPE_FILAMENT);
    }
    plater->on_config_change(bundle->full_config());
    return true;
}

bool BambuSmartPrintService::offer_loaded_filament(Plater* plater, wxWindow* parent, const std::string& preset_name,
                                                   const std::string& loaded_material)
{
    PresetBundle* bundle = wxGetApp().preset_bundle;
    if (preset_name.empty() || !bundle)
        return false;
    wxMessageDialog dlg(parent,
        wxString::Format(_L("The printer has %s loaded, but the filament preset is \"%s\".\n\nSwitch to \"%s\"?"),
            wxString::FromUTF8(loaded_material), wxString::FromUTF8(bundle->filaments.get_edited_preset().name),
            wxString::FromUTF8(preset_name)),
        _L("Filament does not match"), wxYES_NO | wxICON_QUESTION);
    dlg.SetYesNoLabels(_L("Switch preset"), _L("Keep"));
    return dlg.ShowModal() == wxID_YES && select_preset(plater, Preset::TYPE_FILAMENT, preset_name);
}

bool BambuSmartPrintService::try_activate_bbl_printer_profile(Plater* plater)
{
    if (!plater || !wxGetApp().preset_bundle)
        return false;
    if (is_bbl_printer_active())
        return true;
    PresetBundle* bundle = wxGetApp().preset_bundle;
    for (const Preset& preset : bundle->printers) {
        if (!SlicePilot::is_bbl_printer_preset(preset, bundle))
            continue;
        if (!preset.is_visible || !preset.is_compatible)
            continue;
        const std::string name = preset.name;
        if (!select_preset(plater, Preset::TYPE_PRINTER, name))
            return false; // the user kept unsaved changes
        instance().refresh_all_panels();
        return true;
    }
    return false;
}


void BambuSmartPrintService::on_first_guide_completed()
{
    SlicePilotOnboardingCoordinator::on_guide_completed();
}

void BambuSmartPrintService::show_pending_failure_notification(Plater* plater)
{
    if (!plater || m_pending_failures.empty())
        return;
    NotificationManager* nm = plater->get_notification_manager();
    if (!nm)
        return;
    const size_t n = m_pending_failures.size();
    wxString msg = n == 1
        ? _L("Print failed. See what went wrong and which settings may help.")
        : wxString::Format(_L("%zu prints failed. See what went wrong and which settings may help."), n);
    nm->push_notification(NotificationType::CustomNotification,
        NotificationManager::NotificationLevel::WarningNotificationLevel,
        std::string(msg.utf8_str()), std::string(_L("Show details").utf8_str()),
        [](wxEvtHandler*) -> bool {
            post_to_ui([]() { BambuSmartPrintService::instance().flush_pending_failure_dialog(true); });
            return true;
        });
}

void BambuSmartPrintService::on_app_preset_context_changed()
{
    refresh_all_panels();
}

void BambuSmartPrintService::show_settings_compare(const DynamicPrintConfig& before,
                                                   const DynamicPrintConfig& after,
                                                   const std::string& title,
                                                   const std::vector<BambuSmartPrint::SettingChange>* change_reasons)
{
    wxWindow* parent = wxGetApp().plater();
    try {
        BambuSmartPrintCompareDialog dlg(parent, before, after, title, change_reasons);
        dlg.ShowModal();
    } catch (const std::exception& ex) {
        BOOST_LOG_TRIVIAL(error) << "BambuSmartPrint compare dialog: " << ex.what();
        show_error(parent,
            wxString::Format(_L("Could not show settings preview:\n\n%s"), wxString::FromUTF8(ex.what())));
    }
}

void BambuSmartPrintService::apply_config_to_plater(Plater* plater, const DynamicPrintConfig& before,
                                                    const DynamicPrintConfig& proposed,
                                                    bool trigger_reslice, bool show_compare)
{
    const DynamicPrintConfig was = SmartPrintOrchestrator::full_plate_config(plater, wxGetApp().preset_bundle);
    apply_config_with_workflow(plater, before, proposed, trigger_reslice, nullptr);
    if (show_compare && plater && wxGetApp().preset_bundle)
        show_settings_compare(was, SmartPrintOrchestrator::full_plate_config(plater, wxGetApp().preset_bundle),
                              std::string(SLIC3R_APP_FULL_NAME) + " — applied settings");
}

bool BambuSmartPrintService::apply_config_with_workflow(Plater* plater, const DynamicPrintConfig& before,
                                                        const DynamicPrintConfig& proposed,
                                                        bool trigger_reslice,
                                                        const std::vector<BambuSmartPrint::SettingChange>* change_reasons)
{
    (void) change_reasons;
    if (!plater || !wxGetApp().preset_bundle) return false;
    PresetBundle& bundle = *wxGetApp().preset_bundle;
    PartPlate* plate = plater->get_partplate_list().get_curr_plate();
    if (!plate) return false;

    const BambuSmartPrint::SafeModeResult safe = BambuSmartPrint::SafeModeGuard::apply(before, proposed);
    if (safe.had_blocks) {
        wxString warn = _L("Safe mode blocked some risky changes:");
        for (const auto& b : safe.blocked_changes) {
            warn << "\n• " << wxString::FromUTF8(b.key);
        }
        show_info(plater, warn, _L("Smart Print — Safe mode"));
    }

    WrittenSettings written;
    for (const BambuSmartPrint::SettingChange& ch : BambuSmartPrint::ConfigSnapshot::diff(before, safe.config)) {
        try {
            write_setting(plater, plate, bundle, ch, before, safe.config, written);
        } catch (const std::exception& ex) {
            BOOST_LOG_TRIVIAL(warning) << "BambuSmartPrint: skipped setting " << ch.key << ": " << ex.what();
            written.skipped.push_back(ch.key);
        }
    }
    if (!written.skipped.empty()) {
        wxString keys = _L("These settings could not be changed with the presets selected now:");
        for (const std::string& key : written.skipped)
            keys << "\n• " << wxString::FromUTF8(key);
        show_info(plater, keys, _L("Smart Print"));
    }
    if (written.keys.empty())
        return false;

    m_last_baseline = before;
    m_last_applied  = safe.config;

    const std::string printer_id = selected_printer_id();
    BambuSmartPrint::ConfigVersionStack::instance().push("before_apply", printer_id, plate->get_index(), written.undo);

    publish_settings(plater, bundle, written, false);

    // Remember what is in the presets now, so the next suggestions do not adjust it again.
    std::map<std::string, std::string> values;
    const DynamicPrintConfig now = SmartPrintOrchestrator::full_plate_config(plater, &bundle);
    for (const std::string& key : written.keys)
        if (const ConfigOption* opt = now.option(key))
            values[key] = opt->serialize();
    auto& store = BambuSmartPrint::PrinterLearningStore::instance();
    store.record_applied_suggestion(printer_id, std::vector<std::string>(written.keys.begin(), written.keys.end()));
    store.record_applied_values(printer_id, values);

    if (trigger_reslice)
        plater->reslice();

    if (!BambuSmartPrint::PrintGoalSession::instance().goal().empty())
        refresh_from_goal_session(plater);
    return true;
}

bool BambuSmartPrintService::rollback_last_apply(Plater* plater, int64_t since_ms)
{
    PresetBundle* bundle = wxGetApp().preset_bundle;
    PartPlate*    plate  = plater ? plater->get_partplate_list().get_curr_plate() : nullptr;
    if (!plate || !bundle) return false;

    // Entries that change nothing any more (undone by hand, or never applied) are passed over.
    auto& stack = BambuSmartPrint::ConfigVersionStack::instance();
    BambuSmartPrint::ConfigVersionEntry entry;
    while (stack.peek(&entry) && entry.timestamp_utc_ms >= since_ms) {
        std::set<std::string> other_presets;
        const WrittenSettings written = restore_entry(plater, plate, *bundle, entry, other_presets);
        wxString names;
        for (const std::string& name : other_presets)
            names << "\n• " << wxString::FromUTF8(name);
        if (written.keys.empty() && !other_presets.empty()) {
            show_info(plater, _L("The last change was made while other presets were selected. Select them, then undo again:") + names,
                      _L("Smart Print"));
            return false;
        }
        stack.pop(nullptr);
        if (written.keys.empty())
            continue;
        // No safe mode and no new undo entry here: this only brings back what the user had.
        publish_settings(plater, *bundle, written, true);
        wxString msg = _L("The settings from before the last change are back.");
        if (!entry.changes.empty() && !other_presets.empty())
            msg << "\n\n" << _L("Part of the change was made in these presets and is still there:") << names;
        show_info(plater, msg, _L("Smart Print"));
        return true;
    }
    show_info(plater, _L("There is no change to undo."), _L("Smart Print"));
    return false;
}

void BambuSmartPrintService::scan_bambu_printers_on_network()
{
    if (NetworkAgent* agent = wxGetApp().getAgent()) {
        agent->start_discovery(true, false);
        auto* evt = new wxCommandEvent(EVT_UPDATE_MACHINE_LIST);
        wxQueueEvent(&wxGetApp(), evt);
    }
}

bool BambuSmartPrintService::load_printer_profile_for_selected_device(Plater* plater)
{
    if (!plater || !wxGetApp().preset_bundle || !wxGetApp().getDeviceManager())
        return false;
    MachineObject* obj = wxGetApp().getDeviceManager()->get_selected_machine();
    if (!obj) {
        show_info(plater, _L("Select a printer in the Device tab first."), _L("Smart Print"));
        return false;
    }
    // printer_type is a model id ("C11"); the profiles use the name ("Bambu Lab P1P").
    const std::string model = DevPrinterConfigUtil::get_printer_display_name(obj->printer_type);
    const float nozzle = obj->GetExtderSystem() ? obj->GetExtderSystem()->GetNozzleDiameter(MAIN_EXTRUDER_ID) : 0.f;
    const std::string preset = BambuSmartPrint::OrcaProfileMapper::suggest_printer_preset_name(
        *wxGetApp().preset_bundle, model, nozzle > 0.f ? nozzle : 0.4);
    if (preset.empty()) {
        show_info(plater, model.empty()
                ? _L("The printer has not reported its model yet. Wait until it is connected, then try again.")
                : wxString::Format(_L("No profile for %s is installed. Add this printer in the printer list, then try again."),
                                   wxString::FromUTF8(model)),
            _L("Smart Print"));
        return false;
    }
    if (preset != wxGetApp().preset_bundle->printers.get_selected_preset_name()
        && !select_preset(plater, Preset::TYPE_PRINTER, preset))
        return false;
    show_info(plater, wxString::Format(_L("Loaded printer profile: %s"), wxString::FromUTF8(preset)),
              _L("Smart Print"));
    return true;
}

bool BambuSmartPrintService::show_settings_compare_approval(
    const DynamicPrintConfig& before, const DynamicPrintConfig& after,
    const std::string& title,
    const std::vector<BambuSmartPrint::SettingChange>* change_reasons)
{
    wxWindow* parent = smart_print_dialog_parent(wxGetApp().plater());
    if (!parent) return false;
    try {
        BambuSmartPrintCompareDialog dlg(parent, before, after, title, change_reasons, true);
        return dlg.ShowModal() == wxID_OK;
    } catch (...) {
        return false;
    }
}

void BambuSmartPrintService::notify_readiness_suggestions(Plater* plater, int score_percent, size_t change_count)
{
    if (!plater || change_count == 0)
        return;
    NotificationManager* nm = plater->get_notification_manager();
    if (!nm)
        return;
    wxString msg = wxString::Format(
        _L("Smart Print: %d%% ready — %zu suggested change(s). Open Smart Print when you want to review."),
        score_percent, change_count);
    nm->push_notification(
        NotificationType::CustomNotification,
        NotificationManager::NotificationLevel::RegularNotificationLevel,
        std::string(msg.utf8_str()),
        std::string(_L("Open Smart Print").utf8_str()),
        [](wxEvtHandler*) -> bool {
            if (MainFrame* mf = wxGetApp().mainframe)
                mf->select_tab(MainFrame::tpSmartPrint);
            return false;
        });
}

bool BambuSmartPrintService::show_workflow_dialog(Plater* plater, const SmartPrintWorkflowContent& content,
                                                  const DynamicPrintConfig& before, const DynamicPrintConfig& proposed,
                                                  const std::string& compare_title,
                                                  const std::vector<BambuSmartPrint::SettingChange>* change_reasons,
                                                  bool user_initiated)
{
    wxWindow* dlg_parent = smart_print_dialog_parent(plater ? static_cast<wxWindow*>(plater) : nullptr);
    if (!dlg_parent) {
        BOOST_LOG_TRIVIAL(error) << "BambuSmartPrint workflow: no parent window";
        return false;
    }
    if (!user_initiated) {
        if (plater && content.change_count > 0) {
            const int rate = int(std::round(content.success_rate));
            notify_readiness_suggestions(plater, rate, content.change_count);
        }
        return false;
    }
    try {
        for (;;) {
            BambuSmartPrintWorkflowDialog dlg(dlg_parent, content);
            const int rc = dlg.ShowModal();
            if (rc == wxID_NO)
                return true; // one-click Print: go on with the settings as they are
            if (rc != wxID_OK)
                return false;

            if (dlg.preview_requested()) {
                show_settings_compare(before, proposed, compare_title.empty()
                    ? std::string(SLIC3R_APP_FULL_NAME) + " — proposed changes"
                    : compare_title, change_reasons);
                continue; // back to the question
            }

            if (BambuSmartPrint::ConfigSnapshot::diff(before, proposed).empty())
                return true;
            if (!dlg.apply_requested())
                return false;
            if (content.is_failure_workflow && !show_settings_compare_approval(before, proposed, compare_title, change_reasons))
                return false;
            if (!apply_config_with_workflow(plater, before, proposed, true, change_reasons))
                plater->reslice(); // the button says "& slice"
            return true;
        }
    } catch (const std::exception& ex) {
        BOOST_LOG_TRIVIAL(error) << "BambuSmartPrint workflow: " << ex.what();
        show_error(dlg_parent,
            wxString::Format(_L("Smart Print could not complete this action:\n\n%s"), wxString::FromUTF8(ex.what())));
        return false;
    }
}

void BambuSmartPrintService::analyze_current_plate(Plater* plater)
{
    wxWindow* parent = smart_print_dialog_parent(plater ? static_cast<wxWindow*>(plater) : nullptr);
    if (!plater) {
        show_error(parent, _L("No project is open."));
        return;
    }
    if (!is_enabled()) {
        prompt_enable_smart_print(parent);
        return;
    }
    if (!is_bbl_printer_active()) {
        wxMessageDialog dlg(parent, bbl_printer_required_message(), _L("Bambu Lab printer required"),
                          wxYES_NO | wxICON_WARNING);
        dlg.SetYesNoLabels(_L("Switch to Bambu profile"), _L("Cancel"));
        if (dlg.ShowModal() == wxID_YES)
            try_activate_bbl_printer_profile(plater);
        if (!is_bbl_printer_active())
            return;
    }
    if (plater->model().objects.empty()) {
        show_error(parent, _L("Load a model on the plate before running analysis."));
        return;
    }
    try {
        run_auto_workflow(plater, true);
    } catch (const std::exception& ex) {
        BOOST_LOG_TRIVIAL(error) << "BambuSmartPrint analyze: " << ex.what();
        show_error(parent,
            wxString::Format(_L("Smart Print analysis failed:\n\n%s"), wxString::FromUTF8(ex.what())));
    } catch (...) {
        BOOST_LOG_TRIVIAL(error) << "BambuSmartPrint analyze: unknown error";
        show_error(parent, _L("Smart Print analysis failed due to an unexpected error."));
    }
}

void BambuSmartPrintService::analyze_all_plates(Plater* plater)
{
    wxWindow* parent = smart_print_dialog_parent(plater ? static_cast<wxWindow*>(plater) : nullptr);
    try {
        if (!plater) {
            show_error(parent, _L("No project is open."));
            return;
        }
        if (!is_enabled()) {
            show_error(parent, _L("Enable Smart Print in Preferences first."));
            return;
        }
        if (!is_bbl_printer_active()) {
            show_error(parent, bbl_printer_required_message());
            return;
        }
        if (plater->model().objects.empty()) {
            show_error(parent, _L("Load a model before running analysis."));
            return;
        }

        PartPlateList& list = plater->get_partplate_list();
        const int plate_count = list.get_plate_count();
        const int original    = list.get_curr_plate_index();

        const std::string printer_id = selected_printer_id();
        const int curr_plate = list.get_curr_plate_index();
        const BambuSmartPrint::SliceAnalysis  slice     = last_slice_analysis(); // of the plate shown now
        const BambuSmartPrint::SliceAnalysis* slice_ptr = slice.valid ? &slice : nullptr;

        const BambuSmartPrint::PlateBatchSummary batch = BambuSmartPrint::PlateBatchPlanner::analyze_all_plates(
            plate_count, [&](int i) -> BambuSmartPrint::PlateWorkflowInput {
                BambuSmartPrint::PlateWorkflowInput input;
                input.printer_id  = printer_id;
                input.plate_index = i;
                input.slice       = (slice_ptr && i == curr_plate) ? slice_ptr : nullptr;
                PartPlate* plate = list.get_plate(i);
                if (!plate || plate->empty())
                    return input;
                list.select_plate(i);
                input.objects = plate->get_objects_on_this_plate();
                if (wxGetApp().preset_bundle) {
                    input.base_config = wxGetApp().preset_bundle->full_config();
                    input.base_config.apply(*plate->config());
                }
                return input;
            });

        if (original >= 0 && original < plate_count)
            list.select_plate(original);

        if (batch.plates_with_models == 0) {
            show_error(parent, _L("No plates with models to analyze."));
            return;
        }

        BambuSmartPrintBatchDialog dlg(parent, batch);
        const int batch_rc = dlg.ShowModal();
        if (!dlg.open_plate_requested() && batch_rc == wxID_OK)
            dlg.confirm_auto_open();
        if (batch_rc != wxID_OK || !dlg.open_plate_requested())
            return;

        const int pick = dlg.selected_plate_index();
        if (pick < 0 || pick >= plate_count)
            return;

        list.select_plate(pick);
        run_auto_workflow(plater, true);
    } catch (const std::exception& ex) {
        BOOST_LOG_TRIVIAL(error) << "BambuSmartPrint analyze all plates: " << ex.what();
        show_error(parent,
            wxString::Format(_L("Smart Print could not analyze all plates:\n\n%s"), wxString::FromUTF8(ex.what())));
    } catch (...) {
        BOOST_LOG_TRIVIAL(error) << "BambuSmartPrint analyze all plates: unknown error";
        show_error(parent, _L("Smart Print could not analyze all plates due to an unexpected error."));
    }
}

void BambuSmartPrintService::quick_apply_current_plate(Plater* plater, wxWindow* parent)
{
    wxWindow* dlg_parent = smart_print_dialog_parent(parent ? parent : (plater ? static_cast<wxWindow*>(plater) : nullptr));
    if (!plater) {
        show_error(dlg_parent, _L("No project is open."));
        return;
    }
    if (!is_enabled() || !is_bbl_printer_active()) {
        show_error(dlg_parent, !is_enabled() ? _L("Enable Smart Print first.") : bbl_printer_required_message());
        return;
    }
    if (plater->model().objects.empty()) {
        show_error(dlg_parent, _L("Load a model on the plate first."));
        return;
    }

    try {
        PreparedPlateWorkflow prep;
        if (!prepare_plate_workflow(plater, wxGetApp().preset_bundle, prep))
            return;

        refresh_plate_snapshot(plater);

        if (prep.change_count == 0) {
            wxMessageBox(_L("No setting changes to apply — current plate already looks good."),
                         wxString::Format(_L("%s Smart Print"), SLIC3R_APP_FULL_NAME),
                         wxOK | wxICON_INFORMATION, dlg_parent);
            return;
        }

        if (!show_settings_compare_approval(prep.base, prep.proposed,
                std::string(SLIC3R_APP_FULL_NAME) + " — quick apply", &prep.auto_result.changes))
            return;

        apply_config_with_workflow(plater, prep.base, prep.proposed, true, &prep.auto_result.changes);
    } catch (const std::exception& ex) {
        show_error(dlg_parent,
            wxString::Format(_L("Quick apply failed:\n\n%s"), wxString::FromUTF8(ex.what())));
    }
}

void BambuSmartPrintService::export_current_plate_report(Plater* plater, wxWindow* parent)
{
    wxWindow* dlg_parent = smart_print_dialog_parent(parent ? parent : (plater ? static_cast<wxWindow*>(plater) : nullptr));
    if (!plater) {
        show_error(dlg_parent, _L("No project is open."));
        return;
    }

    refresh_plate_snapshot(plater);
    if (m_last_mesh_analysis.volume_mm3 <= 0.0) {
        show_error(dlg_parent, _L("Load a model on the plate before exporting a report."));
        return;
    }

    const int plate_idx = plater->get_partplate_list().get_curr_plate_index();
    wxString default_name = wxString::Format("slicepilot_plate%d_report.json", plate_idx + 1);
    wxString default_dir  = wxString::FromUTF8(BambuSmartPrint::smart_print_data_dir());

    wxFileDialog dlg(dlg_parent, _L("Export Smart Print report"), default_dir, default_name,
                     _L("JSON files (*.json)|*.json"), wxFD_SAVE | wxFD_OVERWRITE_PROMPT);
    if (dlg.ShowModal() != wxID_OK)
        return;

    std::string err;
    const BambuSmartPrint::SliceAnalysis* slice_ptr = last_slice_analysis().valid ? &last_slice_analysis() : nullptr;
    const bool ok = BambuSmartPrint::SmartPrintReportExporter::write_report_file(
        dlg.GetPath().utf8_string(), m_last_mesh_analysis, m_last_readiness,
        m_last_auto_result, m_last_prediction, plate_idx, nullptr, &err, slice_ptr);

    if (ok) {
        wxMessageBox(wxString::Format(_L("Report saved to:\n%s"), dlg.GetPath()),
                     wxString::Format(_L("%s Smart Print"), SLIC3R_APP_FULL_NAME),
                     wxOK | wxICON_INFORMATION, dlg_parent);
    } else {
        show_error(dlg_parent, wxString::Format(_L("Could not save report:\n%s"),
            err.empty() ? _L("Unknown error") : wxString::FromUTF8(err)));
    }
}

wxString BambuSmartPrintService::last_slice_estimate_text() const
{
    return SlicePilotUi::format_slice_estimate_summary(m_last_estimated_print_time, m_last_estimated_filament_g);
}

wxString BambuSmartPrintService::pending_failure_summary() const
{
    if (m_pending_failures.empty())
        return {};
    const auto& pending = m_pending_failures.front();
    wxString title = pending.record.diagnosis.title.empty()
        ? _L("Print failed")
        : wxString::FromUTF8(pending.record.diagnosis.title);
    if (pending.fixes.changes.empty())
        return title;
    return wxString::Format(_L("%s — %zu fix(es) ready"), title, pending.fixes.changes.size());
}

wxString BambuSmartPrintService::pending_failure_action_line() const
{
    if (m_pending_failures.empty())
        return {};
    const auto& pending = m_pending_failures.front();
    if (!pending.record.diagnosis.action_line.empty())
        return wxString::FromUTF8(pending.record.diagnosis.action_line);
    return pending_failure_summary();
}

void BambuSmartPrintService::reset_one_click()
{
    m_one_click_active       = false;
    m_one_click_pending_send = false;
    set_one_click_phase(OneClickPhase::None);
}

void BambuSmartPrintService::finish_one_click(Plater* plater)
{
    const bool send = m_one_click_pending_send;
    reset_one_click();
    if (!send) {
        show_info(plater,
            _L("Smart Print finished slicing. G-code is ready on this plate.\n\n"
               "Install the Bambu Network plug-in and bind a printer to send jobs."),
            _L("Smart Print"));
        refresh_all_panels();
        return;
    }
    set_one_click_phase(OneClickPhase::Exporting);
    const int plate_index = plater->get_partplate_list().get_curr_plate_index();
    post_to_ui([plate_index]() {
        Plater* plater = wxGetApp().plater();
        if (!plater)
            return;
        if (BambuConnect::preferred())
            BambuConnect::send_current_plate(plater);
        else
            plater->send_print_job_for_plate(plate_index, true);
        BambuSmartPrintService::instance().set_one_click_phase(OneClickPhase::None);
        BambuSmartPrintService::instance().refresh_all_panels();
    });
    refresh_all_panels();
}

void BambuSmartPrintService::run_one_click_print(Plater* plater)
{
    wxWindow* parent = smart_print_dialog_parent(plater ? static_cast<wxWindow*>(plater) : nullptr);
    if (!plater) {
        show_error(parent, _L("No project is open."));
        return;
    }

    const PrintGateResult gate = PrintReadinessGate::run(plater, parent);
    if (gate == PrintGateResult::Cancelled)
        return;

    if (m_workflow_running || m_one_click_active) {
        show_error(parent, _L("Smart Print is already running. Wait for the current step to finish."));
        return;
    }
    if (plater->is_background_process_slicing()) {
        show_error(parent, _L("Wait for the current slice or export to finish before starting Smart Print."));
        return;
    }

    if (!BambuSmartPrint::PrintGoalSession::instance().goal().empty())
        refresh_from_goal_session(plater);

    try {
        m_one_click_active           = true;
        m_one_click_pending_send     = (gate == PrintGateResult::Proceed);
        m_pending_smart_slice_followup = false;
        m_post_slice_apply_rounds    = 0;
        set_one_click_phase(OneClickPhase::Analyzing);

        PreparedPlateWorkflow prep;
        bool ready = prepare_plate_workflow(plater, wxGetApp().preset_bundle, prep);
        if (ready && offer_loaded_filament(plater, parent, prep.filament_name, prep.mesh.loaded_material))
            ready = prepare_plate_workflow(plater, wxGetApp().preset_bundle, prep); // for the new filament
        if (!ready) {
            reset_one_click();
            show_error(parent, _L("Could not analyze the current plate."));
            return;
        }

        const BambuSmartPrint::SliceAnalysis& slice = last_slice_analysis();
        m_last_mesh_analysis = prep.mesh;
        m_last_baseline      = prep.base;
        m_last_readiness     = readiness_from_prep(prep, slice.valid ? &slice : nullptr);
        refresh_all_panels();

        // Changes are always shown first; the user can also go on without them.
        if (prep.change_count > 0) {
            set_one_click_phase(OneClickPhase::Applying);
            SmartPrintWorkflowContent content = workflow_content_from(prep, m_last_readiness);
            content.is_one_click_print = true;
            if (!show_workflow_dialog(plater, content, prep.base, prep.proposed,
                    std::string(SLIC3R_APP_FULL_NAME) + " — review before Print", &prep.auto_result.changes)) {
                reset_one_click();
                refresh_all_panels();
                return;
            }
        }

        set_one_click_phase(OneClickPhase::Slicing);
        if (!plater->is_background_process_slicing())
            plater->reslice(); // also invalidates the plate if anything changed since it was sliced
        if (plater->is_background_process_slicing())
            return; // on_slice_completed goes on

        // Nothing was started, so no completion will arrive.
        PartPlate* plate = plater->get_partplate_list().get_curr_plate();
        if (plate && plate->is_slice_result_ready_for_print()) {
            finish_one_click(plater);
        } else {
            reset_one_click();
            refresh_all_panels();
            show_error(parent, _L("The plate could not be sliced, so nothing was sent. Finish editing the model, "
                                  "check the messages in the 3D view, then press Print again."));
        }
    } catch (const std::exception& ex) {
        reset_one_click();
        BOOST_LOG_TRIVIAL(error) << "BambuSmartPrint one-click: " << ex.what();
        show_error(parent,
            wxString::Format(_L("Smart Print could not finish one-click Print:\n\n%s"), wxString::FromUTF8(ex.what())));
    } catch (...) {
        reset_one_click();
        show_error(parent, _L("Smart Print could not finish one-click Print due to an unexpected error."));
    }
}

void BambuSmartPrintService::run_smart_slice(Plater* plater)
{
    if (!plater || m_workflow_running) return;
    if (!is_enabled()) {
        prompt_enable_smart_print(plater);
        return;
    }
    if (!is_bbl_printer_active()) {
        wxMessageDialog dlg(plater, bbl_printer_required_message(), _L("Bambu Lab printer required"),
                          wxYES_NO | wxICON_WARNING);
        dlg.SetYesNoLabels(_L("Switch to Bambu profile"), _L("Cancel"));
        if (dlg.ShowModal() == wxID_YES)
            try_activate_bbl_printer_profile(plater);
        if (!is_bbl_printer_active())
            return;
    }
    if (plater->model().objects.empty()) {
        show_error(plater, _L("Load a model on the plate before using Smart slice."));
        return;
    }

    wxWindow* parent = smart_print_dialog_parent(plater);
    try {
        m_workflow_running = true;
        m_post_slice_apply_rounds = 0;
        struct Guard {
            bool& f;
            ~Guard() { f = false; }
        } guard{ m_workflow_running };

        PreparedPlateWorkflow prep;
        if (!prepare_plate_workflow(plater, wxGetApp().preset_bundle, prep))
            return;
        if (offer_loaded_filament(plater, parent, prep.filament_name, prep.mesh.loaded_material)
            && !prepare_plate_workflow(plater, wxGetApp().preset_bundle, prep))
            return;

        m_last_mesh_analysis = prep.mesh;
        m_last_baseline      = prep.base;
        m_last_readiness     = readiness_from_prep(prep,
            last_slice_analysis().valid ? &last_slice_analysis() : nullptr);

        if (prep.change_count == 0) {
            if (wxMessageBox(_L("No setting changes are recommended. Slice with current settings?"),
                    wxString::Format(_L("%s — Smart slice"), SLIC3R_APP_FULL_NAME),
                    wxYES_NO | wxICON_QUESTION, parent) == wxYES)
                plater->reslice();
            return;
        }

        SmartPrintWorkflowContent content = workflow_content_from(prep, m_last_readiness);
        if (show_workflow_dialog(plater, content, prep.base, prep.proposed,
                                 std::string(SLIC3R_APP_FULL_NAME) + " — smart slice",
                                 &prep.auto_result.changes))
            m_pending_smart_slice_followup = plater->is_background_process_slicing();
    } catch (const std::exception& ex) {
        BOOST_LOG_TRIVIAL(error) << "BambuSmartPrint smart slice: " << ex.what();
        show_error(parent,
            wxString::Format(_L("Smart slice failed:\n\n%s"), wxString::FromUTF8(ex.what())));
    } catch (...) {
        BOOST_LOG_TRIVIAL(error) << "BambuSmartPrint smart slice: unknown error";
        show_error(parent, _L("Smart slice failed due to an unexpected error."));
    }
}

void BambuSmartPrintService::show_history_dialog(wxWindow* parent)
{
    wxWindow* dlg_parent = smart_print_dialog_parent(parent);
    if (!dlg_parent) {
        BOOST_LOG_TRIVIAL(error) << "BambuSmartPrint history: no parent window";
        return;
    }
    try {
        BambuSmartPrintHistoryDialog dlg(dlg_parent);
        dlg.ShowModal();
    } catch (const std::exception& ex) {
        BOOST_LOG_TRIVIAL(error) << "BambuSmartPrint history dialog: " << ex.what();
        show_error(dlg_parent,
            wxString::Format(_L("Could not open print history:\n\n%s"), wxString::FromUTF8(ex.what())));
    }
}

void BambuSmartPrintService::show_privacy_dialog(wxWindow* parent)
{
    wxWindow* dlg_parent = smart_print_dialog_parent(parent);
    if (!dlg_parent) {
        BOOST_LOG_TRIVIAL(error) << "BambuSmartPrint privacy: no parent window";
        return;
    }
    try {
        BambuSmartPrintPrivacyDialog dlg(dlg_parent);
        dlg.ShowModal();
    } catch (const std::exception& ex) {
        BOOST_LOG_TRIVIAL(error) << "BambuSmartPrint privacy dialog: " << ex.what();
        show_error(dlg_parent,
            wxString::Format(_L("Could not open privacy dialog:\n\n%s"), wxString::FromUTF8(ex.what())));
    }
}

bool BambuSmartPrintService::is_bambu_account_logged_in() const
{
    NetworkAgent* agent = wxGetApp().getAgent();
    return agent && agent->is_user_login(BBL_CLOUD_PROVIDER);
}

wxString BambuSmartPrintService::bambu_account_status_text() const
{
    if (wxGetApp().app_config && wxGetApp().app_config->get_stealth_mode())
        return _L("Cloud login disabled (stealth mode).");

    if (wxGetApp().app_config && !wxGetApp().app_config->has_cloud_provider(BBL_CLOUD_PROVIDER))
        return _L("Bambu Lab cloud is off — enable it under Preferences → Online.");

    if (wxGetApp().app_config && !wxGetApp().app_config->get_bool("installed_networking"))
        return _L("Bambu Network plug-in not installed.");

    if (!is_bambu_account_logged_in())
        return _L("Not signed in to Bambu Lab.");

    NetworkAgent* agent = wxGetApp().getAgent();
    std::string display = agent->get_user_nickname(BBL_CLOUD_PROVIDER);
    if (display.empty())
        display = agent->get_user_name(BBL_CLOUD_PROVIDER);
    if (display.empty())
        return _L("Signed in to Bambu Lab.");
    return wxString::Format(_L("Signed in as %s"), wxString::FromUTF8(display));
}

void BambuSmartPrintService::prompt_bambu_login(wxWindow* parent)
{
    wxWindow* dlg_parent = parent ? parent : wxGetApp().plater();

    if (wxGetApp().app_config && wxGetApp().app_config->get_stealth_mode()) {
        show_error(dlg_parent,
            _L("Stealth mode is enabled. Disable it in Preferences to use Bambu Lab cloud login."));
        return;
    }
    if (wxGetApp().app_config && !wxGetApp().app_config->has_cloud_provider(BBL_CLOUD_PROVIDER)) {
        show_error(dlg_parent,
            _L("Turn on “Enable Bambu Cloud” under Preferences → Online, then sign in again."));
        return;
    }
    if (!wxGetApp().getAgent()) {
        show_error(dlg_parent, _L("Network services are not available."));
        return;
    }
    if (!wxGetApp().app_config || !wxGetApp().app_config->get_bool("installed_networking")) {
        wxGetApp().ShowDownNetPluginDlg();
        return;
    }

    BOOST_LOG_TRIVIAL(info) << "BambuSmartPrint: opening Bambu Lab login";
    wxGetApp().ShowUserLogin(true, BBL_CLOUD_PROVIDER);
    if (is_bambu_account_logged_in()) {
        BOOST_LOG_TRIVIAL(info) << "BambuSmartPrint: Bambu Lab login succeeded, refreshing devices";
        wxGetApp().request_user_handle(1, BBL_CLOUD_PROVIDER);
        refresh_all_panels();
    }
}

void BambuSmartPrintService::prompt_bambu_logout()
{
    if (!is_bambu_account_logged_in())
        return;
    BOOST_LOG_TRIVIAL(info) << "BambuSmartPrint: Bambu Lab logout";
    wxGetApp().request_user_logout(BBL_CLOUD_PROVIDER);
}

void BambuSmartPrintService::run_auto_workflow(Plater* plater, bool user_initiated)
{
    if (!plater || m_workflow_running) return;
    if (!wxGetApp().preset_bundle || !SlicePilot::is_active_printer_bbl(*wxGetApp().preset_bundle)) return;
    if (plater->model().objects.empty()) return;

    wxWindow* parent = smart_print_dialog_parent(plater);
    try {
        m_workflow_running = true;
        struct Guard {
            bool& f;
            ~Guard() { f = false; }
        } guard{ m_workflow_running };

        PreparedPlateWorkflow prep;
        if (!prepare_plate_workflow(plater, wxGetApp().preset_bundle, prep))
            return;

        m_last_mesh_analysis = prep.mesh;
        m_last_baseline      = prep.base;
        m_last_readiness     = readiness_from_prep(prep,
            last_slice_analysis().valid ? &last_slice_analysis() : nullptr);

        SmartPrintWorkflowContent content;
        content = workflow_content_from(prep, m_last_readiness);
        PartPlate* plate = plater->get_partplate_list().get_curr_plate();
        if (plate && !plate->is_slice_result_ready_for_print()) {
            content.risk_factors.insert(content.risk_factors.begin(),
                std::string(_L("Slice this plate for slice-aware analysis (unsupported islands, bridges).").utf8_str()));
        }

        refresh_all_panels();
        if (user_initiated) {
            show_workflow_dialog(plater, content, prep.base, prep.proposed,
                std::string(SLIC3R_APP_FULL_NAME) + " — review settings",
                &prep.auto_result.changes, true);
        } else if (prep.change_count > 0) {
            notify_readiness_suggestions(plater, int(std::round(m_last_readiness.score)), prep.change_count);
        }
    } catch (const std::exception& ex) {
        BOOST_LOG_TRIVIAL(error) << "BambuSmartPrint auto workflow: " << ex.what();
        show_error(parent,
            wxString::Format(_L("Smart Print workflow failed:\n\n%s"), wxString::FromUTF8(ex.what())));
    } catch (...) {
        BOOST_LOG_TRIVIAL(error) << "BambuSmartPrint auto workflow: unknown error";
        show_error(parent, _L("Smart Print workflow failed due to an unexpected error."));
    }
}

void BambuSmartPrintService::on_models_loaded(Plater* plater)
{
    PrintPlannerGui::dispatch_model_loaded(plater);
}

void BambuSmartPrintService::open_full_workflow_for_current_plate(Plater* plater)
{
    if (plater)
        run_auto_workflow(plater, true);
}

// Jobs started from here carry the name of the project. A job from the phone, the SD card or another computer
// has nothing to do with what is on the plate.
static bool job_is_current_plate(MachineObject* obj)
{
    Plater*    plater = wxGetApp().plater();
    PartPlate* plate  = plater ? plater->get_partplate_list().get_curr_plate() : nullptr;
    if (!obj || !plate || !plate->is_slice_result_valid() || obj->subtask_name.empty())
        return false;
    const std::vector<ModelObject*> objects = plate->get_objects_on_this_plate();
    const std::string project = plater->get_project_name().utf8_string();
    return (!project.empty() && boost::istarts_with(obj->subtask_name, project))
        || (!objects.empty() && !objects.front()->name.empty() && boost::istarts_with(obj->subtask_name, objects.front()->name));
}

// The printer's id of the job, or one of our own: LAN and SD card jobs have none.
static std::string job_key(MachineObject* obj)
{
    static std::atomic<uint32_t> s_job_seq{ 0 };
    if (!obj->job_id_.empty() && obj->job_id_ != "0")
        return obj->job_id_;
    return "print-" + std::to_string(std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::system_clock::now().time_since_epoch()).count()) + "-" + std::to_string(++s_job_seq);
}

void BambuSmartPrintService::capture_active_print_config(MachineObject* obj)
{
    m_active_print_config = capture_current_plate_config();
    m_has_active_print_config = true;
    m_active_print_config_verified = job_is_current_plate(obj);
    m_active_print_config_hash = BambuSmartPrint::ConfigSnapshot::fingerprint(m_active_print_config);
    m_active_print_plate_index = -1;
    if (Plater* plater = wxGetApp().plater()) {
        if (PartPlate* plate = plater->get_partplate_list().get_curr_plate())
            m_active_print_plate_index = int(plate->get_index());
    }
    if (obj) {
        m_active_print_printer_id = obj->get_dev_id();
        m_active_print_job_id       = obj->job_id_;
    } else {
        m_active_print_printer_id.clear();
        m_active_print_job_id.clear();
    }
}

void BambuSmartPrintService::clear_active_print_config()
{
    m_has_active_print_config = false;
    m_active_print_config     = DynamicPrintConfig();
    m_active_print_printer_id.clear();
    m_active_print_job_id.clear();
    m_active_print_config_hash.clear();
    m_active_print_plate_index = -1;
    m_active_print_config_verified = false;
}

DynamicPrintConfig BambuSmartPrintService::config_for_print_record(MachineObject* obj) const
{
    if (m_has_active_print_config && obj && obj->get_dev_id() == m_active_print_printer_id) {
        if (m_active_print_job_id.empty() || obj->job_id_.empty() || obj->job_id_ == m_active_print_job_id)
            return m_active_print_config;
    }
    return capture_current_plate_config();
}

void BambuSmartPrintService::flush_pending_failure_dialog(bool user_initiated)
{
    if (!user_initiated || m_pending_failures.empty() || m_workflow_running)
        return;
    Plater* plater = wxGetApp().plater();
    if (!plater)
        return;

    m_workflow_running = true;
    struct Guard { bool& f; ~Guard() { f = false; } } guard{ m_workflow_running };

    const PendingFailureDialog pending = std::move(m_pending_failures.front());
    m_pending_failures.pop_front();
    refresh_all_panels();

    // The fixes are worked out again from the settings of today: the failed print may have used other presets.
    const DynamicPrintConfig current = SmartPrintOrchestrator::full_plate_config(plater, wxGetApp().preset_bundle);
    const BambuSmartPrint::PrinterLearningProfile learning =
        BambuSmartPrint::PrinterLearningStore::instance().get_profile(pending.record.printer_id);
    const BambuSmartPrint::AutoSettingsResult fixes = BambuSmartPrint::SettingsOptimizer::optimize_from_diagnosis(
        current, pending.record.diagnosis, &learning, !pending.record.config_snapshot_verified);

    if (AICoachController::is_enabled_for_current_mode()) {
        std::string summary = pending.record.diagnosis.description;
        if (summary.empty())
            summary = pending.record.diagnosis.action_line;
        if (summary.empty())
            summary = _u8L("The last print did not finish successfully. I can suggest safer settings.");

        nlohmann::json root;
        root["message"] = summary;
        nlohmann::json actions = nlohmann::json::array();
        for (const auto& ch : fixes.changes) {
            if (actions.size() >= 6)
                break;
            actions.push_back(nlohmann::json{
                {"type", "set_config"},
                {"preset", "print"},
                {"options", nlohmann::json::object({{ch.key, ch.new_value}})},
            });
        }
        root["actions"] = actions;
        AIGuiOrchestrator::instance().on_print_failure_hint(plater, summary, root);
    } else {
        SmartPrintWorkflowContent content = failure_workflow_content(pending.record, fixes, current);
        show_workflow_dialog(plater, content, current, fixes.config_delta,
                             std::string(SLIC3R_APP_FULL_NAME) + " — failure fixes", &fixes.changes,
                             true);
    }

}

void BambuSmartPrintService::enqueue_failure_workflow(MachineObject* obj)
{
    if (!obj || !should_handle(*obj)) return;

    BambuSmartPrint::PrintFailureRecord record;
    record.timestamp_utc_ms = std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::system_clock::now().time_since_epoch()).count();
    static std::atomic<uint32_t> s_failure_seq{ 0 };
    record.record_id = std::to_string(record.timestamp_utc_ms) + "-"
        + std::to_string(s_failure_seq.fetch_add(1, std::memory_order_relaxed) + 1);
    record.printer_id     = obj->get_dev_id();
    record.printer_name   = obj->get_dev_name();
    record.printer_model  = obj->printer_type;
    record.gcode_file     = obj->m_gcode_file;
    record.subtask_name   = obj->subtask_name;
    record.job_id         = obj->job_id_;
    record.mc_print_error_code = obj->mc_print_error_code;
    record.print_error  = obj->print_error;
    record.mc_print_stage = obj->mc_print_stage;
    record.mc_print_percent = obj->mc_print_percent;
    record.print_status = "FAILED";

    if (obj->GetBed())
        record.bed_temp = obj->GetBed()->GetBedTemp();
    if (auto* ext_sys = obj->GetExtderSystem())
        record.nozzle_temp = float(ext_sys->GetNozzleTempCurrent(MAIN_EXTRUDER_ID));
    record.chamber_temp = obj->chamber_temp;

    if (obj->GetHMS()) {
        for (const DevHMSItem& item : obj->GetHMS()->GetHMSItems())
            record.hms_codes.push_back(item.get_long_error_code());
    }

    record.config_snapshot = config_for_print_record(obj);
    record.config_snapshot_hash = BambuSmartPrint::ConfigSnapshot::fingerprint(record.config_snapshot);
    record.config_snapshot_verified = m_active_print_config_verified
        && obj->get_dev_id() == m_active_print_printer_id
        && (m_active_print_job_id.empty() || obj->job_id_ == m_active_print_job_id);
    record.plate_index = m_active_print_plate_index;

    record.diagnosis = BambuSmartPrint::FailureAnalyzer::analyze_record(record);
    if (record.print_error != 0 && record.diagnosis.confidence < 0.7f)
        // Not in our catalog: use what the printer itself says about this code.
        if (HMSQuery* hms = wxGetApp().get_hms_query())
            if (const wxString msg = hms->query_print_error_msg(obj, record.print_error); !msg.empty())
                record.diagnosis.description = msg.utf8_string();
    if (!record.config_snapshot_verified) {
        record.diagnosis.likely_causes.insert(record.diagnosis.likely_causes.begin(),
            "Plate settings captured at print start may differ from failure-time snapshot");
    }

    if (obj) {
        nlohmann::json extra;
        extra["dev_ip"] = obj->get_dev_ip();
        extra["connection_type"] = obj->connection_type();
        extra["lan_mode"] = obj->is_lan_mode_printer();
        extra["print_status"] = obj->print_status;
        const auto bundle = BambuSmartPrint::FailureLogBundle::capture(record, &extra);
        if (bundle.success)
            record.failure_log_bundle_dir = bundle.bundle_dir;
    }

    BambuSmartPrint::FailureDatabase::instance().append(record);
    check_smart_print_persistence();
    // A guess (low confidence) is shown to the user but teaches nothing.
    BambuSmartPrint::PrinterLearningStore::instance().record_failure(record.printer_id,
        record.diagnosis.confidence >= 0.7f ? record.diagnosis.category : BambuSmartPrint::FailureCategory::Unknown,
        record.config_snapshot, learning_auto_apply(), job_key(obj));
    check_smart_print_persistence();

    const BambuSmartPrint::PrinterLearningProfile learning =
        BambuSmartPrint::PrinterLearningStore::instance().get_profile(record.printer_id);
    BambuSmartPrint::AutoSettingsResult fixes = BambuSmartPrint::SettingsOptimizer::optimize_from_diagnosis(
        record.config_snapshot, record.diagnosis, &learning, !record.config_snapshot_verified);

    PendingFailureDialog pending;
    pending.record = std::move(record);
    pending.fixes  = std::move(fixes);
    m_pending_failures.push_back(std::move(pending));
    SlicePilotOnboardingFunnel::record_first_failure_seen();

    Plater* plater = wxGetApp().plater();
    if (plater)
        show_pending_failure_notification(plater);
    refresh_all_panels();
}

void BambuSmartPrintService::handle_print_failed(MachineObject* obj)
{
    enqueue_failure_workflow(obj);
}

void BambuSmartPrintService::handle_print_cancelled(MachineObject* obj)
{
    if (!obj || !should_handle(*obj)) return;

    const int64_t now_ms = std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::system_clock::now().time_since_epoch()).count();
    if (!m_last_finish_printer_id.empty() && obj->get_dev_id() == m_last_finish_printer_id
        && now_ms - m_last_finish_ms < 120000)
        return;
    if (obj->mc_print_percent >= 95)
        return;

    BambuSmartPrint::PrintFailureRecord record;
    record.timestamp_utc_ms = std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::system_clock::now().time_since_epoch()).count();
    static std::atomic<uint32_t> s_cancel_seq{ 0 };
    record.record_id = std::to_string(record.timestamp_utc_ms) + "-c"
        + std::to_string(s_cancel_seq.fetch_add(1, std::memory_order_relaxed) + 1);
    record.printer_id    = obj->get_dev_id();
    record.printer_name  = obj->get_dev_name();
    record.printer_model = obj->printer_type;
    record.gcode_file    = obj->m_gcode_file;
    record.subtask_name  = obj->subtask_name;
    record.job_id        = obj->job_id_;
    record.mc_print_percent = obj->mc_print_percent;
    record.print_status  = "CANCELLED";

    record.config_snapshot = config_for_print_record(obj);

    record.diagnosis.category     = BambuSmartPrint::FailureCategory::UserCancelled;
    record.diagnosis.title        = "Print cancelled";
    record.diagnosis.description  = "The print was stopped before completion. No learning adjustments were applied.";
    record.diagnosis.confidence   = 1.f;

    BambuSmartPrint::FailureDatabase::instance().append(record);
    check_smart_print_persistence();
}

void BambuSmartPrintService::handle_print_success(MachineObject* obj)
{
    if (!obj || !should_handle(*obj)) return;

    DynamicPrintConfig cfg = config_for_print_record(obj);
    clear_active_print_config();

    BambuSmartPrint::FailureDatabase::instance().append_success(
        obj->get_dev_id(), obj->m_gcode_file, cfg, obj->get_dev_name(), obj->subtask_name);
    check_smart_print_persistence();
    const std::string key = job_key(obj);
    BambuSmartPrint::PrinterLearningStore::instance().record_success(obj->get_dev_id(), key);
    check_smart_print_persistence();

    m_last_finish_printer_id = obj->get_dev_id();
    m_last_finish_ms = std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::system_clock::now().time_since_epoch()).count();

    FirstPrintExperience::record_successful_print();
    SlicePilotOnboardingFunnel::record_first_send();
    SlicePilotSetupHub::refresh_all(wxGetApp().plater());
    refresh_all_panels();

    Plater* plater = wxGetApp().plater();
    {
        const std::string printer_id = obj->get_dev_id();
        const std::string job        = obj->subtask_name.empty() ? obj->m_gcode_file : obj->subtask_name;
        post_to_ui([printer_id, job, cfg, key]() { PrintFeedbackPrompt::offer(printer_id, job, cfg, key); });
    }

    if (plater && AICoachController::is_enabled_for_current_mode()) {
        const std::string job_name = obj->subtask_name.empty() ? obj->m_gcode_file : obj->subtask_name;
        post_to_ui([plater, job_name]() {
            if (wxGetApp().plater())
                AIGuiOrchestrator::instance().on_print_success(plater, job_name);
        });
    }
}

void BambuSmartPrintService::on_printer_status(MachineObject* obj)
{
    if (!obj || obj->get_dev_id().empty() || obj->print_status.empty())
        return;
    // Compared with the state reported last, not with the object's previous value: that one is cleared on every
    // reconnect. The first state seen of a printer only sets the starting point.
    const auto  [it, first] = m_reported_states.try_emplace(obj->get_dev_id(), obj->print_status);
    const std::string old_state = it->second;
    it->second = obj->print_status;
    if (is_running_print_state(obj->print_status))
        m_system_job[obj->get_dev_id()] = obj->print_type == "system" || boost::contains(obj->m_gcode_file, "auto_cali_for_user");
    if (first || old_state == obj->print_status || !should_handle(*obj) || m_system_job[obj->get_dev_id()])
        return; // calibration is not a print

    try {
        on_print_state_changed(obj, old_state, obj->print_status);
    } catch (const std::exception& ex) {
        BOOST_LOG_TRIVIAL(error) << "BambuSmartPrint print state: " << ex.what();
    }
}

void BambuSmartPrintService::on_print_state_changed(MachineObject* obj,
                                                    const std::string& old_state,
                                                    const std::string& new_state)
{
    if (!obj || old_state == new_state) return;

    if (is_running_print_state(new_state) && !is_running_print_state(old_state) && !is_active_print_state(old_state))
        capture_active_print_config(obj);

    if (is_running_print_state(new_state)) {
        if (Plater* plater = wxGetApp().plater()) {
            const int percent = obj->mc_print_percent;
            post_to_ui([plater, percent]() {
                if (wxGetApp().plater())
                    AIGuiOrchestrator::instance().on_print_running(plater, percent);
            });
        }
    }

    if (new_state == "FAILED" && old_state != "FAILED") {
        // Printers end a cancelled job as FAILED, too; the error code tells.
        if (BambuSmartPrint::BambuErrorCatalog::is_cancel_code(obj->print_error))
            handle_print_cancelled(obj);
        else
            handle_print_failed(obj);
        clear_active_print_config();
    } else if (new_state == "FINISH" && old_state != "FINISH") {
        handle_print_success(obj);
    } else if (is_cancel_terminal_state(new_state) && !is_cancel_terminal_state(old_state)) {
        handle_print_cancelled(obj);
        clear_active_print_config();
    } else if (new_state == "IDLE" && is_running_print_state(old_state)
             && obj->mc_print_percent > 0 && obj->mc_print_percent < 100) {
        handle_print_cancelled(obj);
        clear_active_print_config();
    }
}

void BambuSmartPrintService::on_slice_completed(Plater* plater, const Print* print, bool success)
{
    if (!success)
        m_pending_smart_slice_followup = false; // must not show up after some later slice
    if (!plater || !print || !is_enabled()) {
        if (m_one_click_active) {
            reset_one_click();
            refresh_all_panels();
        }
        return;
    }
    if (!success) {
        if (m_one_click_active) {
            reset_one_click();
            show_error(plater, _L("Smart Print: slicing failed after applying suggested settings. Check the notifications panel for details."));
            refresh_all_panels();
        }
        return;
    }
    SlicePilotOnboardingFunnel::record_first_slice();
    if (!is_bbl_printer_active()) {
        reset_one_click();
        return;
    }

    DynamicPrintConfig cfg = wxGetApp().preset_bundle->full_config();
    PartPlate* plate = plater->get_partplate_list().get_curr_plate();
    if (plate)
        cfg.apply(*plate->config());

    m_last_slice_analysis = BambuSmartPrint::SliceGeometryAnalyzer::analyze(*print, cfg);
    m_last_slice_key      = current_plate_key();

    const PrintStatistics& ps = print->print_statistics();
    m_last_estimated_print_time = ps.estimated_normal_print_time;
    m_last_estimated_filament_g = ps.total_weight;

    if (m_last_slice_analysis.valid)
        refresh_post_slice_assessment(plater);
    else
        refresh_all_panels();

    if (m_one_click_active)
        finish_one_click(plater);
    else if (m_pending_smart_slice_followup)
        post_to_ui([this]() { maybe_notify_slice_analysis(wxGetApp().plater()); });
}

void BambuSmartPrintService::maybe_notify_slice_analysis(Plater* plater)
{
    if (m_one_click_active || !m_pending_smart_slice_followup)
        return;
    m_pending_smart_slice_followup = false;
    if (!last_slice_analysis().valid || !plater || !wxGetApp().preset_bundle)
        return;

    PreparedPlateWorkflow prep;
    if (!prepare_plate_workflow(plater, wxGetApp().preset_bundle, prep))
        return;

    m_last_readiness = readiness_from_prep(prep, &m_last_slice_analysis);
    SmartPrintWorkflowContent content = workflow_content_from(prep, m_last_readiness);
    content.is_smart_slice_result = true;
    content.show_success_gauge    = false;

    auto slice_risk_utf8 = [](const wxString& s) { return std::string(s.utf8_str()); };
    std::vector<std::string> slice_risks;
    slice_risks.push_back(slice_risk_utf8(wxString::Format(_L("Unsupported slice area: %.0f%%"),
        m_last_slice_analysis.overhang_area_ratio * 100.f)));
    if (m_last_slice_analysis.unsupported_islands_count > 0)
        slice_risks.push_back(slice_risk_utf8(wxString::Format(
            _L("Unsupported islands: %d"), m_last_slice_analysis.unsupported_islands_count)));
    if (m_last_slice_analysis.bridge_length_max_mm > 0.f)
        slice_risks.push_back(slice_risk_utf8(wxString::Format(
            _L("Longest bridge: %.1f mm"), m_last_slice_analysis.bridge_length_max_mm)));
    for (const std::string& note : m_last_slice_analysis.risk_notes) {
        if (!note.empty())
            slice_risks.push_back(note);
    }
    content.risk_factors.insert(content.risk_factors.begin(), slice_risks.begin(), slice_risks.end());

    if (content.change_count > 0) {
        content.summary = wxString(_L("Smart slice finished. Slice analysis suggests additional changes — "
                                      "preview and apply to re-slice, or dismiss to keep current settings."))
                              .utf8_string();
    } else {
        content.summary = wxString(_L("Smart slice finished. No further setting changes from slice analysis; "
                                      "review geometry risks below."))
                              .utf8_string();
    }

    const bool applied = show_workflow_dialog(plater, content, prep.base, prep.proposed,
            std::string(SLIC3R_APP_FULL_NAME) + " — smart slice results",
            &prep.auto_result.changes);

    if (!applied) {
        m_last_mesh_analysis = prep.mesh;
        m_last_auto_result   = prep.auto_result;
        m_last_prediction    = prep.prediction;
        refresh_all_panels();
    }

    if (applied && content.change_count > 0 && m_post_slice_apply_rounds < 1) {
        ++m_post_slice_apply_rounds;
        m_pending_smart_slice_followup = plater->is_background_process_slicing();
    }
}

}} // namespace
