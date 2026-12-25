#include "PrinterLearningStore.hpp"
#include "BambuSmartPrintJson.hpp"
#include "BambuSmartPrintPaths.hpp"
#include "ConfigOptionRead.hpp"
#include "PrintFeedback.hpp"

#include "nlohmann/json.hpp"

#include <boost/filesystem.hpp>
#include <boost/log/trivial.hpp>
#include <boost/nowide/fstream.hpp>
#include <chrono>
#include <algorithm>
#include <cmath>
#include <stdexcept>

namespace Slic3r {
namespace BambuSmartPrint {

using json = nlohmann::json;
namespace fs = boost::filesystem;

static void atomic_write_json(const std::string& path, const json& root)
{
    if (!atomic_write_text_file(path, root.dump(2)))
        throw std::runtime_error("atomic_write_text_file failed for " + path);
}

static std::string category_key(FailureCategory c) { return failure_category_key(c); }

static int64_t now_ms()
{
    return std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::system_clock::now().time_since_epoch()).count();
}

// The categories a setting can do something about.
static bool teaches(FailureCategory c)
{
    return c == FailureCategory::Adhesion || c == FailureCategory::Filament || c == FailureCategory::Temperature
        || c == FailureCategory::Mechanical;
}

static bool contains(const std::vector<std::string>& v, const std::string& s)
{
    return std::find(v.begin(), v.end(), s) != v.end();
}

static void start_job(PrinterLearningProfile& p, const std::string& key, bool failed)
{
    p.last_job_ms     = now_ms();
    p.last_job_key    = key.empty() ? "job-" + std::to_string(p.last_job_ms) : key;
    p.last_job_failed = failed;
    p.last_job_reports.clear();
    p.last_job_categories.clear();
}

static void clamp_adjustments(PrinterLearningProfile& p);
static void decay_adjustments(PrinterLearningProfile& p, float factor);

static void clamp_adjustments(PrinterLearningProfile& p)
{
    auto clamp = [&](const char* key, float lo, float hi) {
        auto it = p.setting_adjustments.find(key);
        if (it != p.setting_adjustments.end())
            it->second = std::max(lo, std::min(hi, it->second));
    };
    clamp("initial_layer_speed", -30.f, 0.f);
    clamp("bed_temperature", 0.f, 15.f);
    clamp("brim_width", 0.f, 10.f);
    clamp("retraction_length", 0.f, 2.f);
    clamp("outer_wall_speed", -40.f, 0.f);
    clamp("fan_min_speed", 0.f, 20.f);
}

static void decay_adjustments(PrinterLearningProfile& p, float factor)
{
    for (auto& kv : p.setting_adjustments)
        kv.second *= factor;
    clamp_adjustments(p);
}

static void maybe_decay_bias(PrinterLearningProfile& p)
{
    const int64_t now = std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::system_clock::now().time_since_epoch()).count();
    constexpr int64_t kWeekMs = 7LL * 24 * 3600 * 1000;
    if (p.last_bias_decay_ms > 0 && now - p.last_bias_decay_ms < kWeekMs)
        return;
    decay_adjustments(p, 0.95f);
    p.last_bias_decay_ms = now;
}

static void bump_attribution(PrinterLearningProfile& p, const std::vector<std::string>& keys, bool positive)
{
    auto& bucket = positive ? p.setting_attribution_positive : p.setting_attribution_negative;
    for (const std::string& key : keys) {
        if (key.empty())
            continue;
        ++bucket[key];
    }
}

PrinterLearningStore& PrinterLearningStore::instance()
{
    static PrinterLearningStore s;
    return s;
}

static bool backup_corrupt_learning(const std::string& path)
{
    if (!fs::exists(path)) return false;
    try {
        fs::remove(path + ".corrupt");
        fs::rename(path, path + ".corrupt");
        return true;
    } catch (...) {
        return false;
    }
}

static std::map<std::string, PrinterLearningProfile> read_profiles(const std::string& path)
{
    std::map<std::string, PrinterLearningProfile> profiles;
    boost::nowide::ifstream ifs(path);
    json root;
    ifs >> root;
    for (auto it = root.begin(); it != root.end(); ++it) {
        if (it.key() == "_schema_version" || !it.value().is_object())
            continue;
        PrinterLearningProfile p;
        p.printer_id = it.key();
        const json& v = it.value();
        p.total_prints      = v.value("total_prints", 0);
        p.successful_prints = v.value("successful_prints", 0);
        p.failed_prints     = v.value("failed_prints", 0);
        p.last_failure_ms   = v.value("last_failure_ms", (int64_t)0);
        p.last_success_ms   = v.value("last_success_ms", (int64_t)0);
        if (v.contains("failures_by_category"))
            for (auto fc = v["failures_by_category"].begin(); fc != v["failures_by_category"].end(); ++fc)
                p.failures_by_category[fc.key()] = fc.value().get<int>();
        if (v.contains("user_feedback") && v["user_feedback"].is_object())
            for (auto uf = v["user_feedback"].begin(); uf != v["user_feedback"].end(); ++uf)
                if (uf.value().is_number_integer())
                    p.user_feedback[uf.key()] = uf.value().get<int>();
        if (v.contains("setting_adjustments"))
            for (auto sa = v["setting_adjustments"].begin(); sa != v["setting_adjustments"].end(); ++sa)
                p.setting_adjustments[sa.key()] = sa.value().get<float>();
        if (v.contains("category_bias_paused"))
            for (auto cp = v["category_bias_paused"].begin(); cp != v["category_bias_paused"].end(); ++cp)
                p.category_bias_paused[cp.key()] = cp.value().get<bool>();
        p.applied_learning_count  = v.value("applied_learning_count", 0);
        p.helpful_learning_count  = v.value("helpful_learning_count", 0);
        p.last_bias_decay_ms      = v.value("last_bias_decay_ms", (int64_t)0);
        if (v.contains("setting_attribution_positive"))
            for (auto sa = v["setting_attribution_positive"].begin(); sa != v["setting_attribution_positive"].end(); ++sa)
                p.setting_attribution_positive[sa.key()] = sa.value().get<int>();
        if (v.contains("setting_attribution_negative"))
            for (auto sa = v["setting_attribution_negative"].begin(); sa != v["setting_attribution_negative"].end(); ++sa)
                p.setting_attribution_negative[sa.key()] = sa.value().get<int>();
        if (v.contains("last_applied_setting_keys") && v["last_applied_setting_keys"].is_array())
            for (const auto& k : v["last_applied_setting_keys"])
                if (k.is_string())
                    p.last_applied_setting_keys.push_back(k.get<std::string>());
        if (v.contains("pending_learning")) {
            for (const auto& item : v["pending_learning"]) {
                PendingLearningItem pl;
                pl.item_id      = item.value("item_id", "");
                pl.category_key = item.value("category_key", "");
                pl.summary      = item.value("summary", "");
                pl.created_ms   = item.value("created_ms", (int64_t)0);
                if (!pl.item_id.empty())
                    p.pending_learning.push_back(std::move(pl));
            }
        }
        if (v.contains("applied_settings") && v["applied_settings"].is_object())
            for (auto as = v["applied_settings"].begin(); as != v["applied_settings"].end(); ++as)
                p.applied_settings[as.key()] = { as.value().value("value", ""), as.value().value("bias", 0.f) };
        if (v.contains("last_job") && v["last_job"].is_object()) {
            const json& job       = v["last_job"];
            p.last_job_key        = job.value("key", "");
            p.last_job_failed     = job.value("failed", false);
            p.last_job_ms         = job.value("ms", (int64_t)0);
            p.last_job_reports    = job.value("reports", std::vector<std::string>());
            p.last_job_categories = job.value("categories", std::vector<std::string>());
        }
        clamp_adjustments(p);
        profiles[p.printer_id] = std::move(p);
    }
    return profiles;
}

void PrinterLearningStore::load(std::vector<std::string>* load_errors)
{
    ensure_smart_print_storage_ready();
    std::lock_guard<std::mutex> lock(m_mutex);
    m_had_load_error = false;
    m_load_errors.clear();
    m_storage_path = smart_print_data_dir();
    fs::create_directories(m_storage_path);
    const std::string path = m_storage_path + "/learning.json";
    m_profiles.clear();
    if (!fs::exists(path))
        return;

    try {
        m_profiles = read_profiles(path);
    } catch (const std::exception& e) {
        m_had_load_error = true;
        const std::string msg = std::string("BambuSmartPrint: failed to load learning.json: ") + e.what();
        m_load_errors.push_back(msg);
        BOOST_LOG_TRIVIAL(error) << msg;
        backup_corrupt_learning(path);
        m_profiles.clear();
    }

    if (load_errors && !m_load_errors.empty())
        load_errors->insert(load_errors->end(), m_load_errors.begin(), m_load_errors.end());
}

bool PrinterLearningStore::save()
{
    std::lock_guard<std::mutex> lock(m_mutex);
    m_last_save_error.clear();
    if (m_storage_path.empty())
        m_storage_path = smart_print_data_dir();
    fs::create_directories(m_storage_path);
    json root;
    root["_schema_version"] = 2;
    for (const auto& kv : m_profiles) {
        const PrinterLearningProfile& p = kv.second;
        json v;
        v["total_prints"]      = p.total_prints;
        v["successful_prints"] = p.successful_prints;
        v["failed_prints"]     = p.failed_prints;
        v["last_failure_ms"]   = p.last_failure_ms;
        v["last_success_ms"]   = p.last_success_ms;
        v["failures_by_category"] = p.failures_by_category;
        v["user_feedback"]        = p.user_feedback;
        v["setting_adjustments"]  = p.setting_adjustments;
        v["category_bias_paused"] = p.category_bias_paused;
        v["applied_learning_count"] = p.applied_learning_count;
        v["helpful_learning_count"] = p.helpful_learning_count;
        v["last_bias_decay_ms"]     = p.last_bias_decay_ms;
        v["setting_attribution_positive"] = p.setting_attribution_positive;
        v["setting_attribution_negative"] = p.setting_attribution_negative;
        v["last_applied_setting_keys"] = p.last_applied_setting_keys;
        json applied = json::object();
        for (const auto& as : p.applied_settings)
            applied[as.first] = { { "value", as.second.value }, { "bias", as.second.bias } };
        v["applied_settings"] = applied;
        v["last_job"] = { { "key", p.last_job_key }, { "failed", p.last_job_failed }, { "ms", p.last_job_ms },
                          { "reports", p.last_job_reports }, { "categories", p.last_job_categories } };
        json pending = json::array();
        for (const PendingLearningItem& pl : p.pending_learning) {
            pending.push_back({
                { "item_id", pl.item_id },
                { "category_key", pl.category_key },
                { "summary", pl.summary },
                { "created_ms", pl.created_ms }
            });
        }
        v["pending_learning"] = pending;
        root[p.printer_id] = v;
    }
    try {
        atomic_write_json(m_storage_path + "/learning.json", root);
        return true;
    } catch (const std::exception& e) {
        m_last_save_error = std::string("learning.json: ") + e.what();
        BOOST_LOG_TRIVIAL(error) << "BambuSmartPrint: failed to save learning.json: " << e.what();
        return false;
    }
}

PrinterLearningProfile PrinterLearningStore::get_profile(const std::string& printer_id) const
{
    std::lock_guard<std::mutex> lock(m_mutex);
    auto it = m_profiles.find(printer_id);
    if (it != m_profiles.end())
        return it->second;
    PrinterLearningProfile p;
    p.printer_id = printer_id;
    return p;
}

void PrinterLearningStore::apply_category_bias(PrinterLearningProfile& p, FailureCategory category,
                                               const DynamicPrintConfig& config)
{
    const std::string cat = category_key(category);
    const bool paused = p.category_bias_paused.count(cat) && p.category_bias_paused.at(cat);
    if (paused)
        return;

    if (category == FailureCategory::Adhesion) {
        p.setting_adjustments["initial_layer_speed"] -= 5.f;
        p.setting_adjustments["bed_temperature"] += 3.f;
        p.setting_adjustments["brim_width"] = std::max(p.setting_adjustments["brim_width"], 5.f);
    } else if (category == FailureCategory::Filament) {
        p.setting_adjustments["retraction_length"] += 0.5f;
    } else if (category == FailureCategory::Temperature) {
        p.setting_adjustments["bed_temperature"] += 2.f;
    } else if (category == FailureCategory::Mechanical) {
        p.setting_adjustments["outer_wall_speed"] -= 5.f;
    }

    if (category == FailureCategory::Adhesion && config_get_float(config, "initial_layer_print_height") > 0.3f)
        p.setting_adjustments["initial_layer_speed"] -= 2.f;

    clamp_adjustments(p);
}

void PrinterLearningStore::learn(PrinterLearningProfile& p, FailureCategory category,
                                 const DynamicPrintConfig& config, bool apply_now)
{
    if (!teaches(category))
        return;
    if (apply_now)
        apply_category_bias(p, category, config);
    else
        enqueue_pending(p, category);
}

void PrinterLearningStore::enqueue_pending(PrinterLearningProfile& p, FailureCategory category)
{
    const std::string cat = category_key(category);
    PendingLearningItem item;
    item.category_key = cat;
    item.created_ms   = now_ms();
    item.item_id = std::to_string(item.created_ms) + "-" + cat;
    switch (category) {
    case FailureCategory::Adhesion:
        item.summary = "Slower first layer, higher bed temp, wider brim";
        break;
    case FailureCategory::Filament:
        item.summary = "Increase retraction slightly";
        break;
    case FailureCategory::Temperature:
        item.summary = "Raise bed temperature bias";
        break;
    case FailureCategory::Mechanical:
        item.summary = "Reduce outer wall speed bias";
        break;
    default:
        item.summary = "Adjust settings based on recent failure category";
        break;
    }
    p.pending_learning.push_back(std::move(item));
    if (p.pending_learning.size() > 20)
        p.pending_learning.erase(p.pending_learning.begin(),
            p.pending_learning.begin() + (p.pending_learning.size() - 20));
}

void PrinterLearningStore::record_failure(const std::string& printer_id, FailureCategory category,
                                          const DynamicPrintConfig& config, bool apply_bias_immediately,
                                          const std::string& job_key)
{
    if (category == FailureCategory::UserCancelled)
        return;

    {
        std::lock_guard<std::mutex> lock(m_mutex);
        PrinterLearningProfile& p = m_profiles[printer_id];
        p.printer_id = printer_id;
        maybe_decay_bias(p);
        p.total_prints++;
        p.failed_prints++;
        const std::string cat = category_key(category);
        p.failures_by_category[cat]++;
        start_job(p, job_key, true);
        p.last_job_categories.push_back(cat);
        p.last_failure_ms = p.last_job_ms;
        bump_attribution(p, p.last_applied_setting_keys, false);
        learn(p, category, config, apply_bias_immediately);
    }
    save();
}

bool PrinterLearningStore::approve_pending_learning(const std::string& printer_id, const std::string& item_id)
{
    bool found = false;
    {
        std::lock_guard<std::mutex> lock(m_mutex);
        auto it = m_profiles.find(printer_id);
        if (it == m_profiles.end())
            return false;
        PrinterLearningProfile& p = it->second;
        for (auto pit = p.pending_learning.begin(); pit != p.pending_learning.end(); ++pit) {
            if (pit->item_id != item_id)
                continue;
            const FailureCategory cat = failure_category_from_key(pit->category_key);
            apply_category_bias(p, cat, DynamicPrintConfig());
            p.pending_learning.erase(pit);
            found = true;
            break;
        }
    }
    if (found)
        save();
    return found;
}

bool PrinterLearningStore::dismiss_pending_learning(const std::string& printer_id, const std::string& item_id)
{
    bool found = false;
    {
        std::lock_guard<std::mutex> lock(m_mutex);
        auto it = m_profiles.find(printer_id);
        if (it == m_profiles.end())
            return false;
        PrinterLearningProfile& p = it->second;
        for (auto pit = p.pending_learning.begin(); pit != p.pending_learning.end(); ++pit) {
            if (pit->item_id != item_id)
                continue;
            p.pending_learning.erase(pit);
            found = true;
            break;
        }
    }
    if (found)
        save();
    return found;
}

void PrinterLearningStore::record_applied_suggestion(const std::string& printer_id)
{
    record_applied_suggestion(printer_id, {});
}

void PrinterLearningStore::record_applied_suggestion(const std::string& printer_id,
                                                       const std::vector<std::string>& setting_keys)
{
    {
        std::lock_guard<std::mutex> lock(m_mutex);
        PrinterLearningProfile& p = m_profiles[printer_id];
        p.printer_id = printer_id;
        ++p.applied_learning_count;
        if (!setting_keys.empty())
            p.last_applied_setting_keys = setting_keys;
    }
    save();
}

// The value of an option, or the values of a list one by one.
static std::vector<std::string> option_entries(const DynamicPrintConfig& config, const std::string& key)
{
    const ConfigOption* opt = config.option(key);
    if (!opt)
        return {};
    if (const auto* list = dynamic_cast<const ConfigOptionVectorBase*>(opt))
        return list->vserialize();
    return { opt->serialize() };
}

static std::string applied_id(const std::string& key, const std::string& value) { return key + "=" + value; }

void PrinterLearningStore::record_applied_values(const std::string& printer_id, const DynamicPrintConfig& was,
                                                 const DynamicPrintConfig& now, const std::vector<std::string>& keys)
{
    {
        std::lock_guard<std::mutex> lock(m_mutex);
        PrinterLearningProfile& p = m_profiles[printer_id];
        p.printer_id = printer_id;
        for (const std::string& key : keys) {
            const auto                     it     = p.setting_adjustments.find(smart_print_lesson_name(key));
            const std::vector<std::string> before = option_entries(was, key), after = option_entries(now, key);
            for (size_t n = 0; n < after.size(); ++n)
                if (n >= before.size() || before[n] != after[n])
                    p.applied_settings[applied_id(key, after[n])] = { after[n], it == p.setting_adjustments.end() ? 0.f : it->second };
        }
    }
    save();
}

void PrinterLearningStore::record_diagnosis_feedback(const std::string& printer_id, FailureCategory category,
                                                       const std::string& feedback)
{
    {
        std::lock_guard<std::mutex> lock(m_mutex);
        PrinterLearningProfile& p = m_profiles[printer_id];
        p.printer_id = printer_id;
        const std::string cat = category_key(category);
        if (feedback == "not_helpful")
            p.category_bias_paused[cat] = true;
        else if (feedback == "helpful") {
            p.category_bias_paused[cat] = false;
            ++p.helpful_learning_count;
        }
    }
    save();
}

void PrinterLearningStore::resume_category(const std::string& printer_id, FailureCategory category)
{
    {
        std::lock_guard<std::mutex> lock(m_mutex);
        const auto it = m_profiles.find(printer_id);
        if (it == m_profiles.end())
            return;
        it->second.category_bias_paused.erase(category_key(category));
    }
    save();
}

void PrinterLearningStore::clear_all_data()
{
    {
        std::lock_guard<std::mutex> lock(m_mutex);
        m_profiles.clear();
    }
    save();
}

size_t PrinterLearningStore::profile_count() const
{
    std::lock_guard<std::mutex> lock(m_mutex);
    return m_profiles.size();
}

void PrinterLearningStore::record_success(const std::string& printer_id, const std::string& job_key)
{
    {
        std::lock_guard<std::mutex> lock(m_mutex);
        PrinterLearningProfile& p = m_profiles[printer_id];
        p.printer_id = printer_id;
        maybe_decay_bias(p);
        p.total_prints++;
        p.successful_prints++;
        start_job(p, job_key, false);
        p.last_success_ms = p.last_job_ms;
        bump_attribution(p, p.last_applied_setting_keys, true);
        decay_adjustments(p, 0.9f);
        p.last_applied_setting_keys.clear();
    }
    save();
}

bool PrinterLearningStore::record_print_feedback(const std::string& printer_id, const std::string& issue_id,
                                                 const DynamicPrintConfig& config, const std::string& job_key)
{
    const PrintFeedbackIssue* issue = issue_id == "good" ? nullptr : PrintFeedback::find(issue_id);
    if (issue_id != "good" && !issue)
        return false;
    {
        std::lock_guard<std::mutex> lock(m_mutex);
        PrinterLearningProfile& p = m_profiles[printer_id];
        p.printer_id = printer_id;
        // Nothing known about this print from the printer: the report itself is the record. Reports
        // within two hours are about the same print.
        constexpr int64_t kSamePrintMs = 2LL * 3600 * 1000;
        const bool        older_print  = !job_key.empty() && !p.last_job_key.empty() && job_key != p.last_job_key;
        const bool        from_report  = p.last_job_key.empty() || p.last_job_key.compare(0, 7, "report-") == 0;
        if (!older_print && from_report && (p.last_job_key.empty() || now_ms() - p.last_job_ms > kSamePrintMs)) {
            start_job(p, "report-" + std::to_string(now_ms()), false);
            ++p.total_prints;
            ++p.successful_prints;
        }
        if (!older_print) {
            if (contains(p.last_job_reports, issue_id))
                return true; // already told (prompt and assistant)
            p.last_job_reports.push_back(issue_id);
        }

        ++p.user_feedback[issue_id];
        if (issue && older_print) {
            learn(p, issue->category, config, m_auto_apply);
        } else if (issue) {
            if (!p.last_job_failed) {
                // It was counted as a success; the user says otherwise.
                p.last_job_failed   = true;
                p.successful_prints = std::max(0, p.successful_prints - 1);
                ++p.failed_prints;
                p.last_failure_ms = now_ms();
            }
            const std::string cat = category_key(issue->category);
            if (issue->category != FailureCategory::Unknown && !contains(p.last_job_categories, cat)) {
                // The user's word replaces "unknown" from the printer.
                const auto unknown = std::find(p.last_job_categories.begin(), p.last_job_categories.end(), "unknown");
                if (unknown != p.last_job_categories.end()) {
                    p.last_job_categories.erase(unknown);
                    if (--p.failures_by_category["unknown"] <= 0)
                        p.failures_by_category.erase("unknown");
                }
                p.last_job_categories.push_back(cat);
                ++p.failures_by_category[cat];
                learn(p, issue->category, config, m_auto_apply);
            }
        }
    }
    save();
    return true;
}

static bool category_paused(const PrinterLearningProfile& p, FailureCategory cat)
{
    const std::string key = category_key(cat);
    auto it = p.category_bias_paused.find(key);
    return it != p.category_bias_paused.end() && it->second;
}

const AppliedSetting* PrinterLearningStore::still_applied(const PrinterLearningProfile* profile, const DynamicPrintConfig& base,
                                                          const std::string& key, size_t entry)
{
    const std::vector<std::string> entries = profile ? option_entries(base, key) : std::vector<std::string>();
    if (entry >= entries.size())
        return nullptr;
    const auto it = profile->applied_settings.find(applied_id(key, entries[entry]));
    return it == profile->applied_settings.end() ? nullptr : &it->second;
}

void PrinterLearningStore::apply_profile(const PrinterLearningProfile& p, const DynamicPrintConfig& base,
                                         DynamicPrintConfig& config, std::vector<SettingChange>* changes)
{
    auto note = [&](const std::string& key, const char* reason) {
        if (!changes)
            return;
        const ConfigOption* old = base.option(key);
        changes->push_back({ key, old ? old->serialize() : "", config.option(key)->serialize(), reason });
    };

    struct Lesson { const char* name; FailureCategory category; double lo, hi, step; const char* reason; };
    static const Lesson lessons[] = {
        { "initial_layer_speed", FailureCategory::Adhesion, 15., 1000., 1., "Learned: slower first layer after adhesion issues" },
        { "outer_wall_speed", FailureCategory::Mechanical, 20., 1000., 1., "Learned: outer wall speed bias" },
        { "bed_temperature", FailureCategory::Adhesion, 0., 120., 1., "Learned: bed temperature bias from history" },
        { "retraction_length", FailureCategory::Filament, 0., 10., 0.01, "Learned: retraction bias after filament issues" },
        { "fan_min_speed", FailureCategory::Temperature, 0., 100., 1., "Learned: minimum fan bias" },
    };
    for (const Lesson& lesson : lessons) {
        const auto adj = p.setting_adjustments.find(lesson.name);
        if (adj == p.setting_adjustments.end() || category_paused(p, lesson.category))
            continue;
        for (const std::string& key : smart_print_option_keys(config, lesson.name)) {
            const auto* temps    = std::string(lesson.name) == "bed_temperature" ? config.option<ConfigOptionInts>(key) : nullptr;
            const auto  delta_of = [&](size_t n) {
                double delta = adj->second;
                if (const AppliedSetting* done = still_applied(&p, base, key, n)) {
                    delta -= done->bias;
                    if (delta * adj->second <= 0.)
                        return 0.; // already in, or the lesson has faded since
                }
                // At most the 15 % that safe mode accepts, so that the lesson is not dropped as a whole.
                if (temps && n < temps->values.size() && temps->values[n] > 0)
                    delta = std::min(delta, std::floor(0.15 * temps->values[n]));
                return std::round(delta / lesson.step) * lesson.step;
            };
            if (config_shift(config, key, delta_of, lesson.lo, lesson.hi))
                note(key, lesson.reason);
        }
    }

    const auto brim = p.setting_adjustments.find("brim_width");
    if (brim == p.setting_adjustments.end() || brim->second <= 0.f || category_paused(p, FailureCategory::Adhesion))
        return;
    const auto adhesion = p.failures_by_category.find("adhesion");
    if (adhesion != p.failures_by_category.end() && adhesion->second >= 2 && config.has("brim_type")
        && config.opt_serialize("brim_type") != "outer_only") {
        config.set_deserialize_strict("brim_type", "outer_only");
        note("brim_type", "Learning: adhesion history — prefer brim");
    }
    if (config.has("brim_width") && config_get_float(config, "brim_width") < brim->second) {
        config_shift(config, "brim_width", brim->second - config_get_float(config, "brim_width"), 0., 100.);
        note("brim_width", "Learned: wider brim from adhesion history");
    }
}

void PrinterLearningStore::apply_learning_to_config(const std::string& printer_id, DynamicPrintConfig& config) const
{
    const DynamicPrintConfig base = config;
    apply_profile(get_profile(printer_id), base, config);
}

bool PrinterLearningStore::merge_file(const std::string& path)
{
    auto other = read_profiles(path);
    {
        std::lock_guard<std::mutex> lock(m_mutex);
        m_profiles.merge(other); // keeps the entries that exist on both sides
    }
    return save();
}

} // namespace BambuSmartPrint
} // namespace Slic3r
