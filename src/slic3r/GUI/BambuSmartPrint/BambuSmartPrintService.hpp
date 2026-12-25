#ifndef slic3r_BambuSmartPrintService_hpp_
#define slic3r_BambuSmartPrintService_hpp_

#include <deque>
#include <map>
#include <string>
#include <vector>
#include <wx/string.h>
#include <wx/weakref.h>
#include "libslic3r/BambuSmartPrint/BambuSmartPrintTypes.hpp"
#include "libslic3r/BambuSmartPrint/PrintPlannerTypes.hpp"
#include "libslic3r/PrintConfig.hpp"

namespace Slic3r {
class Model;
class DynamicPrintConfig;
class MachineObject;
class Print;

namespace GUI {

class Plater;
class BambuSmartPrintPanel;
struct SmartPrintWorkflowContent;

class BambuSmartPrintService
{
public:
    static BambuSmartPrintService& instance();

    static bool is_enabled();
    static void set_enabled(bool enabled);
    enum class AutoLoadMode : int {
        Off = 0,
        Notify = 1,
        FullDialog = 2, // Apply AI recommendations via Assistant on model load
    };

    static AutoLoadMode auto_load_mode();
    static void set_auto_load_mode(AutoLoadMode mode);
    static bool auto_on_model_load(); // true if Notify or FullDialog
    static void set_auto_on_model_load(bool enabled); // maps to Off / FullDialog

    static bool learning_auto_apply();
    static void set_learning_auto_apply(bool enabled);
    static bool safe_mode_enabled();
    static void set_safe_mode_enabled(bool enabled);
    static bool should_handle(const MachineObject& obj);

    static bool is_bbl_printer_active();
    static wxString bbl_printer_required_message();

    void initialize();
    void on_models_loaded(Plater* plater);
    /** Call after a status message of a printer was read completely (UI thread). */
    void on_printer_status(MachineObject* obj);
    void on_slice_completed(Plater* plater, const Print* print, bool success);

    void analyze_current_plate(Plater* plater);
    void analyze_all_plates(Plater* plater);
    void quick_apply_current_plate(Plater* plater, wxWindow* parent = nullptr);
    void export_current_plate_report(Plater* plater, wxWindow* parent = nullptr);
    void run_smart_slice(Plater* plater);
    /** Load settings → slice → open Send print job (minimal Smart Print prompts). */
    void run_one_click_print(Plater* plater);
    wxString pending_failure_summary() const;
    wxString pending_failure_action_line() const;
    static bool try_fix_filament_mismatch(Plater* plater);
    bool one_click_print_active() const { return m_one_click_active; }

    enum class OneClickPhase : int {
        None = 0,
        Analyzing,
        Applying,
        Slicing,
        Exporting,
    };
    OneClickPhase one_click_phase() const { return m_one_click_phase; }
    size_t        pending_failure_count() const { return m_pending_failures.size(); }
    bool          has_storage_save_error() const { return m_storage_save_error_notified; }

    static void prompt_enable_smart_print(wxWindow* parent);
    static bool try_activate_bbl_printer_profile(Plater* plater);
    /** Select a preset like the user would (Preset::Type): asks about unsaved changes, updates the sidebar. */
    static bool select_preset(Plater* plater, int type, const std::string& name);
    static void on_first_guide_completed();
    void        show_pending_failure_notification(Plater* plater);
    /** Show queued failure workflow UI only when the user explicitly opens it. */
    void        flush_pending_failure_dialog(bool user_initiated = false);
    void show_history_dialog(wxWindow* parent);
    void show_privacy_dialog(wxWindow* parent);
    void open_full_workflow_for_current_plate(Plater* plater);

    bool is_bambu_account_logged_in() const;
    wxString bambu_account_status_text() const;
    void prompt_bambu_login(wxWindow* parent = nullptr);
    void prompt_bambu_logout();

    void register_preferences_panel(BambuSmartPrintPanel* panel);
    void unregister_preferences_panel(BambuSmartPrintPanel* panel);
    void register_main_panel(BambuSmartPrintPanel* panel);
    void unregister_main_panel(BambuSmartPrintPanel* panel);
    void refresh_all_panels();
    void on_app_preset_context_changed();

    void show_settings_compare(const DynamicPrintConfig& before, const DynamicPrintConfig& after,
                               const std::string& title = "",
                               const std::vector<BambuSmartPrint::SettingChange>* change_reasons = nullptr);
    void apply_config_to_plater(Plater* plater, const DynamicPrintConfig& before,
                                const DynamicPrintConfig& proposed,
                                bool trigger_reslice, bool show_compare = true);
    bool apply_config_with_workflow(Plater* plater, const DynamicPrintConfig& before,
                                    const DynamicPrintConfig& proposed,
                                    bool trigger_reslice,
                                    const std::vector<BambuSmartPrint::SettingChange>* change_reasons = nullptr);
    /** Undo the last change Smart Print or the assistant applied. Tells the user what came of it.
     *  Changes made before since_ms (UTC) are left alone. */
    bool rollback_last_apply(Plater* plater, int64_t since_ms = 0);
    void scan_bambu_printers_on_network();
    bool load_printer_profile_for_selected_device(Plater* plater);
    bool show_settings_compare_approval(const DynamicPrintConfig& before, const DynamicPrintConfig& after,
                                        const std::string& title,
                                        const std::vector<BambuSmartPrint::SettingChange>* change_reasons = nullptr);

    const DynamicPrintConfig& last_baseline_config() const { return m_last_baseline; }
    const DynamicPrintConfig& last_applied_config() const { return m_last_applied; }
    const BambuSmartPrint::ModelAnalysis& last_mesh_analysis() const { return m_last_mesh_analysis; }
    /** Of the current plate as it is now; not valid when another plate or an edited model was sliced. */
    const BambuSmartPrint::SliceAnalysis& last_slice_analysis() const;
    const BambuSmartPrint::ReadinessReport& last_readiness_report() const { return m_last_readiness; }
    const BambuSmartPrint::AutoSettingsResult& last_auto_result() const { return m_last_auto_result; }
    const BambuSmartPrint::SuccessPrediction& last_prediction() const { return m_last_prediction; }
    const std::string& last_estimated_print_time() const { return m_last_estimated_print_time; }
    double last_estimated_filament_g() const { return m_last_estimated_filament_g; }
    wxString last_slice_estimate_text() const;
    /** Recompute mesh/readiness cache for the current plate (no UI refresh). */
    void update_plate_assessment_data(Plater* plater);
    void refresh_plate_snapshot(Plater* plater);
    void refresh_post_slice_assessment(Plater* plater);
    /** Sync cached mesh/readiness/config from a PrintPlanner result. */
    void sync_from_plan(const BambuSmartPrint::PrintPlan& plan);
    /** Parse + merge user text into PrintGoalSession (unified goal entry). */
    void merge_print_goal(const std::string& user_text);
    /** Replan from session goal and refresh readiness cache + panels. */
    void refresh_from_goal_session(Plater* plater);

    /** Non-blocking toast when readiness suggestions exist but no modal was shown. */
    static void notify_readiness_suggestions(Plater* plater, int score_percent, size_t change_count);

private:
    BambuSmartPrintService() = default;

    bool show_workflow_dialog(Plater* plater, const SmartPrintWorkflowContent& content,
                              const DynamicPrintConfig& before, const DynamicPrintConfig& proposed,
                              const std::string& compare_title,
                              const std::vector<BambuSmartPrint::SettingChange>* change_reasons = nullptr,
                              bool user_initiated = true);

    void run_auto_workflow(Plater* plater, bool user_initiated = false);
    void on_print_state_changed(MachineObject* obj, const std::string& old_state, const std::string& new_state);
    void reset_one_click();
    void finish_one_click(Plater* plater); // the plate is sliced: send it or say that it is ready
    // Ask to use a preset for the filament the printer has loaded. True when the preset was switched.
    bool offer_loaded_filament(Plater* plater, wxWindow* parent, const std::string& preset_name, const std::string& loaded_material);
    void handle_print_failed(MachineObject* obj);
    void handle_print_cancelled(MachineObject* obj);
    void handle_print_success(MachineObject* obj);
    void notify_storage_errors();
    void notify_storage_save_error(const std::string& detail);
    void check_smart_print_persistence();
    void set_one_click_phase(OneClickPhase phase);
    void maybe_notify_slice_analysis(Plater* plater);
    void enqueue_failure_workflow(MachineObject* obj);
    void capture_active_print_config(MachineObject* obj);
    void clear_active_print_config();
    DynamicPrintConfig config_for_print_record(MachineObject* obj) const;
    BambuSmartPrint::PlateContext plate_context_from_cache(Plater* plater) const;

    DynamicPrintConfig m_last_baseline;
    DynamicPrintConfig m_last_applied;
    BambuSmartPrint::ModelAnalysis   m_last_mesh_analysis;
    BambuSmartPrint::SliceAnalysis   m_last_slice_analysis;
    std::string                      m_last_slice_key; // plate and models it belongs to
    BambuSmartPrint::ReadinessReport      m_last_readiness;
    BambuSmartPrint::AutoSettingsResult   m_last_auto_result;
    BambuSmartPrint::SuccessPrediction    m_last_prediction;
    bool m_workflow_running{ false };
    bool m_pending_smart_slice_followup{ false };
    int  m_post_slice_apply_rounds{ 0 };
    bool m_one_click_active{ false };
    bool m_one_click_pending_send{ false };
    OneClickPhase m_one_click_phase{ OneClickPhase::None };
    bool m_storage_save_error_notified{ false };
    std::map<std::string, std::string> m_reported_states; // printer id -> last print state
    std::map<std::string, bool>        m_system_job;      // printer id -> its job is a calibration
    std::string m_last_finish_printer_id;
    int64_t     m_last_finish_ms{ 0 };
    wxWeakRef<BambuSmartPrintPanel> m_preferences_panel;
    wxWeakRef<BambuSmartPrintPanel> m_main_panel;

    struct PendingFailureDialog {
        BambuSmartPrint::PrintFailureRecord record;
        BambuSmartPrint::AutoSettingsResult fixes;
    };
    std::deque<PendingFailureDialog> m_pending_failures;

    DynamicPrintConfig m_active_print_config;
    std::string        m_active_print_printer_id;
    std::string        m_active_print_job_id;
    std::string        m_active_print_config_hash;
    int                m_active_print_plate_index{ -1 };
    bool               m_active_print_config_verified{ false };
    bool               m_has_active_print_config{ false };
    std::string        m_last_estimated_print_time;
    double             m_last_estimated_filament_g{ 0.0 };
};

} // namespace GUI
} // namespace Slic3r

#endif
