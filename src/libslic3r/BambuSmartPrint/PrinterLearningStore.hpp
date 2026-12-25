#ifndef slic3r_PrinterLearningStore_hpp_
#define slic3r_PrinterLearningStore_hpp_

#include "BambuSmartPrintTypes.hpp"
#include <mutex>
#include <map>
#include <vector>
#include <string>

namespace Slic3r {
namespace BambuSmartPrint {

class PrinterLearningStore
{
public:
    static PrinterLearningStore& instance();

    void load(std::vector<std::string>* load_errors = nullptr);
    bool save();
    const std::string& last_save_error() const { return m_last_save_error; }

    bool had_load_error() const { return m_had_load_error; }
    const std::vector<std::string>& load_error_messages() const { return m_load_errors; }

    PrinterLearningProfile get_profile(const std::string& printer_id) const;
    void record_failure(const std::string& printer_id, FailureCategory category, const DynamicPrintConfig& config,
                        bool apply_bias_immediately = true, const std::string& job_key = {});
    void record_success(const std::string& printer_id, const std::string& job_key = {});
    /** Off: lessons wait for the user's approval (see approve_pending_learning). */
    void set_auto_apply(bool on) { m_auto_apply = on; }
    /** The user's verdict on the latest print of this printer: "good", or a
     *  PrintFeedback issue id. An issue turns a recorded success into a failure
     *  of the issue's category and learns from it. Each answer counts once per
     *  print, so telling both the prompt and the assistant is harmless. When the
     *  printer reported nothing, the answer itself is counted as a print. With a
     *  job_key the answer is about that print; if a newer one was counted since,
     *  the counters stay as they are. False on unknown id. */
    bool record_print_feedback(const std::string& printer_id, const std::string& issue_id,
                               const DynamicPrintConfig& config, const std::string& job_key = {});
    void record_diagnosis_feedback(const std::string& printer_id, FailureCategory category, const std::string& feedback);
    /** Learn from this category again after "not helpful" turned it off. */
    void resume_category(const std::string& printer_id, FailureCategory category);
    void record_applied_suggestion(const std::string& printer_id);
    /** Remember what was written to these options, so it is not adjusted twice. was and now are the
     *  full config before and after; list entries (one per filament) that did not change are left out. */
    void record_applied_values(const std::string& printer_id, const DynamicPrintConfig& was, const DynamicPrintConfig& now,
                               const std::vector<std::string>& keys);
    void record_applied_suggestion(const std::string& printer_id, const std::vector<std::string>& setting_keys);

    bool approve_pending_learning(const std::string& printer_id, const std::string& item_id);
    bool dismiss_pending_learning(const std::string& printer_id, const std::string& item_id);

    /** Apply what was learned on top of config. base is the config the user has now: a setting that
     *  still holds a value Smart Print wrote only gets what was learned since then. */
    static void apply_profile(const PrinterLearningProfile& profile, const DynamicPrintConfig& base,
                              DynamicPrintConfig& config, std::vector<SettingChange>* changes = nullptr);
    /** Set when this setting (or this entry of a list) holds a value Smart Print wrote, for this preset or another. */
    static const AppliedSetting* still_applied(const PrinterLearningProfile* profile, const DynamicPrintConfig& base,
                                               const std::string& key, size_t entry = 0);
    void apply_learning_to_config(const std::string& printer_id, DynamicPrintConfig& config) const;
    /** Add the printers of a learning.json that are not known here; existing ones are kept. */
    bool merge_file(const std::string& path);
    void clear_all_data();
    size_t profile_count() const;

private:
    PrinterLearningStore() = default;
    void learn(PrinterLearningProfile& p, FailureCategory category, const DynamicPrintConfig& config, bool apply_now);
    void apply_category_bias(PrinterLearningProfile& p, FailureCategory category, const DynamicPrintConfig& config);
    void enqueue_pending(PrinterLearningProfile& p, FailureCategory category);

    mutable std::mutex m_mutex;
    std::map<std::string, PrinterLearningProfile> m_profiles;
    std::string m_storage_path;
    bool m_auto_apply{ true };
    bool m_had_load_error{ false };
    std::vector<std::string> m_load_errors;
    std::string m_last_save_error;
};

} // namespace BambuSmartPrint
} // namespace Slic3r

#endif
