#include "SettingsOptimizer.hpp"
#include "AutoSettingsEngine.hpp"
#include "ConfigOptionRead.hpp"
#include "PrinterLearningStore.hpp"
#include "libslic3r/PrintConfig.hpp"

#include <cstdlib>
#include <unordered_set>

namespace Slic3r {
namespace BambuSmartPrint {

// Applies one recommended fix. "+5" adds to every element; a plain value never undoes a more careful
// setting the user already has (a slower speed, a wider brim).
static void apply_fix(DynamicPrintConfig& cfg, const SettingChange& fix, std::vector<SettingChange>& changes)
{
    if (fix.key.empty() || fix.new_value.empty())
        return;
    const bool  relative = fix.new_value[0] == '+' || fix.new_value[0] == '-';
    const float value    = float(std::atof(fix.new_value.c_str()));

    for (const std::string& key : smart_print_option_keys(cfg, fix.key)) {
        SettingChange applied;
        applied.key       = key;
        applied.old_value = cfg.option(key)->serialize();
        applied.reason    = fix.reason;

        const bool speed = key.find("speed") != std::string::npos;
        if (relative)
            config_shift(cfg, key, value, 0., 1000.);
        else if (speed || key == "brim_width") {
            const float now = config_get_float(cfg, key);
            if (speed ? value < now : value > now)
                config_shift(cfg, key, value - now, 0., 1000.);
        } else {
            try {
                cfg.set_deserialize_strict(key, fix.new_value);
            } catch (const std::exception&) {
                continue;
            }
        }
        applied.new_value = cfg.option(key)->serialize();
        if (applied.new_value != applied.old_value)
            changes.push_back(std::move(applied));
    }
}

namespace {

static bool is_conservative_allowed_key(const std::string& key)
{
    static const std::unordered_set<std::string> kAllowed = {
        "brim_type", "brim_width", "enable_support", "support_type", "support_on_build_plate_only",
        "support_threshold_angle", "elefant_foot_compensation", "initial_layer_print_height",
        "sparse_infill_density", "detect_thin_wall",
    };
    return kAllowed.count(key) > 0;
}

} // namespace

AutoSettingsResult SettingsOptimizer::optimize_from_diagnosis(const DynamicPrintConfig& current,
                                                              const FailureDiagnosis& diagnosis,
                                                              const PrinterLearningProfile* learning,
                                                              bool conservative)
{
    AutoSettingsResult result;
    DynamicPrintConfig cfg = current;

    for (const SettingChange& fix : diagnosis.recommended_fixes) {
        if (conservative && !is_conservative_allowed_key(fix.key))
            continue;
        apply_fix(cfg, fix, result.changes);
    }

    // The fix list above already slows the first layer. Only when it could not (unverified snapshot),
    // use what this printer taught.
    const bool slowed = config_get_float(cfg, "initial_layer_speed") < config_get_float(current, "initial_layer_speed");
    if (learning && diagnosis.category == FailureCategory::Adhesion && !slowed) {
        PrinterLearningProfile adhesion;
        adhesion.failures_by_category = learning->failures_by_category;
        adhesion.category_bias_paused = learning->category_bias_paused;
        adhesion.applied_settings     = learning->applied_settings;
        if (const auto it = learning->setting_adjustments.find("initial_layer_speed"); it != learning->setting_adjustments.end())
            adhesion.setting_adjustments.insert(*it);
        PrinterLearningStore::apply_profile(adhesion, current, cfg, &result.changes);
    }

    result.config_delta = std::move(cfg);
    result = AutoSettingsEngine::apply_safe_mode_to_suggestions(current, std::move(result));
    std::string summary = "Suggested " + std::to_string(result.changes.size()) + " fixes based on: " + diagnosis.title;
    if (conservative && !result.changes.empty())
        summary += " (conservative — settings snapshot unverified)";
    result.summary = summary + result.summary;
    return result;
}

} // namespace BambuSmartPrint
} // namespace Slic3r
