#include "AutoSettingsEngine.hpp"
#include "AutoSettingsRules.hpp"
#include "ConfigOptionRead.hpp"
#include "ConfigSnapshot.hpp"
#include "MaterialAdvisor.hpp"
#include "MeshGeometryAnalyzer.hpp"
#include "MeshAnalysisCache.hpp"
#include "PrinterLearningStore.hpp"
#include "SafeModeGuard.hpp"

#include "libslic3r/Model.hpp"
#include "libslic3r/PrintConfig.hpp"

#include <algorithm>
#include <cmath>
#include <memory>

namespace Slic3r {
namespace BambuSmartPrint {

namespace {

static void apply_change(AutoSettingsResult& result, const DynamicPrintConfig& base,
                         DynamicPrintConfig& delta, const std::string& key,
                         const std::string& value, const std::string& reason)
{
    if (key.empty() || !delta.has(key))
        return;
    SettingChange ch;
    ch.key    = key;
    ch.reason = reason;
    if (const ConfigOption* opt = base.option(key))
        ch.old_value = opt->serialize();
    ConfigOption* opt = delta.option(key);
    if (auto* vec = dynamic_cast<ConfigOptionVectorBase*>(opt); vec && vec->size() > 1) {
        // One value per filament: change all of them, keep the list as long as it was.
        const std::unique_ptr<ConfigOption> one(opt->clone());
        if (!one->deserialize(value))
            return;
        for (size_t i = 0; i < vec->size(); ++i)
            vec->set_at(one.get(), i, 0);
    } else
        delta.set_deserialize_strict(key, value);
    ch.new_value = opt->serialize();
    result.changes.push_back(std::move(ch));
}

// Relative rules start from what the user has. If that is a value Smart Print set before, the
// rule is already in it; applying it again would make every run slower than the one before.
static void slow_outer_wall(AutoSettingsResult& result, const DynamicPrintConfig& base, DynamicPrintConfig& delta,
                            const PrinterLearningProfile* learning, double cut, double lowest, const char* reason)
{
    if (!base.has("outer_wall_speed") || PrinterLearningStore::still_applied(learning, base, "outer_wall_speed"))
        return;
    const double target = std::max(lowest, double(config_get_float(base, "outer_wall_speed")) - cut);
    if (target < config_get_float(delta, "outer_wall_speed") - 0.5)
        apply_change(result, base, delta, "outer_wall_speed", std::to_string(int(std::lround(target))), reason);
}

static void raise_fan(AutoSettingsResult& result, const DynamicPrintConfig& base, DynamicPrintConfig& delta,
                      const PrinterLearningProfile* learning, double by, const char* reason)
{
    const auto per_filament = [&](size_t n) {
        return PrinterLearningStore::still_applied(learning, base, "fan_max_speed", n) ? 0. : by;
    };
    DynamicPrintConfig raised;
    raised.apply_only(base, { "fan_max_speed" }, true);
    if (config_shift(raised, "fan_max_speed", per_filament, 0., 100.)) {
        delta.set_key_value("fan_max_speed", raised.option("fan_max_speed")->clone());
        result.changes.push_back({ "fan_max_speed", base.option("fan_max_speed")->serialize(),
                                   delta.option("fan_max_speed")->serialize(), reason });
    }
}

// Warm the bed of the plate in use to at least target for the ABS and ASA filaments of the project.
// 0 (filament does not support the plate) stays.
static void raise_bed(AutoSettingsResult& result, const DynamicPrintConfig& base, DynamicPrintConfig& delta,
                      int below, int target, const char* reason)
{
    for (const std::string& key : smart_print_option_keys(delta, "bed_temperature")) {
        auto* temps = delta.option<ConfigOptionInts>(key);
        if (!temps)
            continue;
        bool changed = false;
        for (size_t i = 0; i < temps->values.size(); ++i) {
            int&              t      = temps->values[i];
            const std::string family = MaterialAdvisor::detect_filament_family(base, int(i));
            if (t > 0 && t < below && (family == "ABS" || family == "ASA")) {
                t       = target;
                changed = true;
            }
        }
        if (changed)
            result.changes.push_back({ key, base.option(key)->serialize(), temps->serialize(), reason });
    }
}

static void strip_raft(DynamicPrintConfig& delta, AutoSettingsResult& result,
                       const DynamicPrintConfig& base)
{
    if (!delta.has("raft_layers"))
        return;
    if (config_get_int(delta, "raft_layers", 0) > 0)
        apply_change(result, base, delta, "raft_layers", "0",
                     "SlicePilot: brim and tree supports — no raft (Bambu Studio style)");
}

static void enable_tree_support(AutoSettingsResult& result, const DynamicPrintConfig& base,
                                DynamicPrintConfig& delta, const char* reason)
{
    apply_change(result, base, delta, "enable_support", "1", reason);
    if (delta.has("support_type"))
        apply_change(result, base, delta, "support_type", "tree(auto)",
                     "Bambu-style tree supports for overhangs");
    if (delta.has("support_on_build_plate_only"))
        apply_change(result, base, delta, "support_on_build_plate_only", "1",
                     "Tree supports anchored to build plate");
}

} // namespace

ModelAnalysis AutoSettingsEngine::analyze_model(const Model& model)
{
    return analyze_model(model, DynamicPrintConfig());
}

ModelAnalysis AutoSettingsEngine::analyze_model(const Model& model, const DynamicPrintConfig& config)
{
    const std::string key = MeshAnalysisCache::instance().cache_key_for_objects(model.objects, config);
    ModelAnalysis cached;
    if (MeshAnalysisCache::instance().lookup(key, &cached))
        return cached;
    ModelAnalysis a = MeshGeometryAnalyzer::analyze(model, config);
    MeshAnalysisCache::instance().store(key, a);
    return a;
}

AutoSettingsResult AutoSettingsEngine::suggest_settings(const Model& model, const DynamicPrintConfig& base_config,
                                                      const PrinterLearningProfile* learning,
                                                      const SliceAnalysis* slice)
{
    return suggest_settings_for_objects(model.objects, base_config, learning, slice);
}

AutoSettingsResult AutoSettingsEngine::suggest_settings_for_objects(const std::vector<ModelObject*>& objects,
                                                                    const DynamicPrintConfig& base_config,
                                                                    const PrinterLearningProfile* learning,
                                                                    const SliceAnalysis* slice,
                                                                    int plate_index)
{
    AutoSettingsResult result;
    const AutoSettingsThresholds& rules = auto_settings_thresholds();
    const std::string cache_key = MeshAnalysisCache::instance().cache_key_for_objects(
        objects, base_config, plate_index);
    ModelAnalysis analysis;
    if (!MeshAnalysisCache::instance().lookup(cache_key, &analysis)) {
        analysis = MeshGeometryAnalyzer::analyze_objects(objects, base_config);
        MeshAnalysisCache::instance().store(cache_key, analysis);
    }
    DynamicPrintConfig delta = base_config;

    strip_raft(delta, result, base_config);

    const double overhang = std::max(analysis.overhang_face_ratio, analysis.overhang_ratio);
    const std::string active_filament = MaterialAdvisor::detect_filament_family(base_config);

    if (active_filament == "TPU" || analysis.suggested_material == "TPU") {
        if (delta.has("outer_wall_speed")) {
            float speed = config_get_float(base_config, "outer_wall_speed");
            if (speed > 40.f)
                apply_change(result, base_config, delta, "outer_wall_speed", "35",
                             "Flexible filament — slow outer walls");
        }
        if (delta.has("initial_layer_speed")) {
            float speed = config_get_float(base_config, "initial_layer_speed");
            if (speed > 30.f)
                apply_change(result, base_config, delta, "initial_layer_speed", "25",
                             "TPU — slower first layer");
        }
    }

    if (active_filament == "ASA" || analysis.suggested_material == "ABS") {
        if (analysis.height_mm > 80.0)
            raise_bed(result, base_config, delta, 95, 100, "ABS/ASA — higher bed for tall prints");
    }

    const bool brim_off     = delta.has("brim_type") && delta.opt_serialize("brim_type") == "no_brim";
    const bool shaky        = analysis.tall_narrow || analysis.aspect_ratio > 3.5 || analysis.first_layer_contact_ratio < 0.38;
    if (analysis.needs_brim && (brim_off || shaky)) { // a large but steady part is left to the automatic brim
        apply_change(result, base_config, delta, "brim_type", "outer_only", "Model geometry benefits from brim");
        if (!delta.has("brim_width") || config_get_float(delta, "brim_width") < 3.0f)
            apply_change(result, base_config, delta, "brim_width", "5", "Wider brim for adhesion");
    }

    if (analysis.tall_narrow)
        enable_tree_support(result, base_config, delta, "Tall narrow model — stability supports");
    else if (overhang > rules.overhang_steep)
        enable_tree_support(result, base_config, delta, "Steep overhang faces — tree supports");
    else if (overhang > rules.overhang_moderate && analysis.first_layer_contact_ratio < 0.35)
        enable_tree_support(result, base_config, delta, "Low bed contact with overhangs");

    if (slice && slice->valid) {
        if (slice->overhang_area_ratio > rules.slice_overhang_support
            && delta.has("enable_support") && !config_get_bool(delta, "enable_support"))
            enable_tree_support(result, base_config, delta, "Slice shows unsupported regions");

        if (slice->unsupported_islands_count >= rules.slice_islands_moderate && delta.has("support_type"))
            apply_change(result, base_config, delta, "support_type", "tree(auto)",
                         "Slice islands — tree support");

        if (slice->overhang_area_ratio > rules.slice_overhang_steep && delta.has("support_threshold_angle")) {
            // Slopes flatter than the threshold get support, so a larger angle means more support.
            const int cur = config_get_int(delta, "support_threshold_angle", 0); // 0 = automatic
            if (cur > 0 && cur < 40)
                apply_change(result, base_config, delta, "support_threshold_angle", "40",
                             "Unsupported area in the slice — support steeper slopes too");
        }

        if (slice->bridge_length_max_mm > rules.slice_bridge_slow_mm)
            slow_outer_wall(result, base_config, delta, learning,
                            slice->bridge_length_max_mm > rules.slice_bridge_high_mm ? 15. : 10., 20.,
                            "Long bridges in slice — slower outer walls");

        if (slice->overhang_area_ratio > rules.slice_overhang_moderate && delta.has("fan_max_speed"))
            raise_fan(result, base_config, delta, learning, 10., "Slice overhangs — increase cooling");
    }

    if (analysis.needs_brim && analysis.first_layer_contact_ratio < rules.first_layer_brim) {
        apply_change(result, base_config, delta, "brim_type", "outer_only",
                     "Low bed contact — outer brim (no raft)");
        if (!delta.has("brim_width") || config_get_float(delta, "brim_width") < 5.0f)
            apply_change(result, base_config, delta, "brim_width", "8",
                         "Wider brim for first-layer adhesion");
    }

    if (overhang > rules.overhang_fan && delta.has("fan_max_speed"))
        raise_fan(result, base_config, delta, learning, 15., "Steep overhangs — increase part cooling");

    if (overhang > rules.overhang_high)
        slow_outer_wall(result, base_config, delta, learning, 15., 25., "High overhang load — slower outer walls");

    if (analysis.is_small_part && delta.has("initial_layer_print_height")) {
        float lh = config_get_float(base_config, "initial_layer_print_height");
        if (lh > 0.22f)
            apply_change(result, base_config, delta, "initial_layer_print_height", "0.2",
                         "Small part — finer first layer for detail");
    }

    if (analysis.complexity_score >= rules.complexity_thin_wall && delta.has("detect_thin_wall")) {
        apply_change(result, base_config, delta, "detect_thin_wall", "1",
                     "Complex geometry — detect thin walls");
    }

    if (analysis.large_flat_top && analysis.max_xy_mm > rules.large_flat_xy_mm && analysis.height_mm < 25.0 && delta.has("ironing_type")) {
        apply_change(result, base_config, delta, "ironing_type", "top",
                     "Large flat top surface — enable top ironing");
    }

    if (active_filament == "ABS") {
        raise_bed(result, base_config, delta, 90, 100, "ABS — higher bed temperature");
    } else if (analysis.suggested_material == "PETG" && delta.has("outer_wall_speed")) {
        float speed = config_get_float(delta, "outer_wall_speed");
        if (speed > 120.f)
            apply_change(result, base_config, delta, "outer_wall_speed", "100",
                         "PETG recommended — moderate outer wall speed");
    }

    if (analysis.height_mm > rules.tall_height_mm * 0.9 && delta.has("slow_down_layers")) {
        const int layers = config_get_int(delta, "slow_down_layers", 0);
        if (layers < 4)
            apply_change(result, base_config, delta, "slow_down_layers", "4",
                         "Tall print — slow first layers (Bambu adhesion profile)");
    }

    if ((active_filament == "ABS" || active_filament == "ASA" || analysis.suggested_material == "ABS")
        && analysis.height_mm > 100.0 && delta.has("chamber_temperature")) {
        const float chamber = config_get_float(delta, "chamber_temperature", 0.f);
        if (chamber < 45.f)
            apply_change(result, base_config, delta, "chamber_temperature", "55",
                         "Tall ABS/ASA — heated chamber reduces warping");
    }

    if (analysis.max_part_volume_mm3 > rules.large_volume_mm3 && delta.has("sparse_infill_density")) {
        float infill = config_get_float(base_config, "sparse_infill_density");
        if (infill > 25.f)
            apply_change(result, base_config, delta, "sparse_infill_density", "15",
                         "Large solid model — reduce infill to save time");
    } else if (analysis.is_small_part && delta.has("sparse_infill_density")) {
        float infill = config_get_float(base_config, "sparse_infill_density");
        if (infill < 18.f)
            apply_change(result, base_config, delta, "sparse_infill_density", "20",
                         "Small part — slightly higher infill for strength");
    }

    // What this printer taught, once, on top of everything else (the only place that applies it).
    if (learning)
        PrinterLearningStore::apply_profile(*learning, base_config, delta, &result.changes);

    strip_raft(delta, result, base_config);
    result.config_delta = std::move(delta);
    result = apply_safe_mode_to_suggestions(base_config, std::move(result));
    result.summary = "SlicePilot tuned for Bambu Lab (" + analysis.suggested_material + "): "
                     + std::to_string(result.changes.size()) + " adjustments — tree supports, no raft." + result.summary;
    return result;
}

std::string AutoSettingsEngine::suggested_orientation_hint(const ModelAnalysis& analysis)
{
    if (!analysis.suggested_orientation_hint.empty())
        return analysis.suggested_orientation_hint;
    if (analysis.tall_narrow)
        return "lay_flat_for_stability";
    if (analysis.overhang_face_ratio > auto_settings_thresholds().overhang_high)
        return "rotate_to_minimize_overhang";
    return {};
}

AutoSettingsResult AutoSettingsEngine::apply_safe_mode_to_suggestions(const DynamicPrintConfig& base_config,
                                                                      AutoSettingsResult result)
{
    if (SafeModeGuard::is_enabled() && !result.changes.empty()) {
        SafeModeResult safe    = SafeModeGuard::apply(base_config, result.config_delta);
        result.config_delta    = std::move(safe.config);
        result.blocked_changes = std::move(safe.blocked_changes);
        if (safe.had_blocks && !result.blocked_changes.empty())
            result.summary += " (" + std::to_string(result.blocked_changes.size()) + " blocked by safe mode)";
    }

    // List exactly what differs from the current settings: one line per setting with all its reasons.
    std::vector<SettingChange>       listed;
    const std::vector<SettingChange> diff = ConfigSnapshot::diff(base_config, result.config_delta);
    auto add = [&](const std::string& key) {
        const auto d = std::find_if(diff.begin(), diff.end(), [&key](const SettingChange& c) { return c.key == key; });
        if (d == diff.end() || std::any_of(listed.begin(), listed.end(), [&key](const SettingChange& c) { return c.key == key; }))
            return;
        SettingChange line = *d;
        for (const SettingChange& ch : result.changes)
            if (ch.key == key && !ch.reason.empty() && line.reason.find(ch.reason) == std::string::npos)
                line.reason += (line.reason.empty() ? "" : "; ") + ch.reason;
        listed.push_back(std::move(line));
    };
    for (const SettingChange& ch : result.changes)
        add(ch.key);
    for (const SettingChange& d : diff)
        add(d.key);
    result.changes = std::move(listed);
    return result;
}

std::string AutoSettingsEngine::suggest_filament_preset_name(const PresetBundle& bundle, const ModelAnalysis& analysis)
{
    // Only what the printer really has loaded is a reason to change the filament; the shape of a model is not.
    if (analysis.loaded_material.empty())
        return {};
    const DynamicPrintConfig& current = bundle.filaments.get_edited_preset().config;
    if (MaterialAdvisor::detect_filament_family(current) == analysis.loaded_material)
        return {};
    for (const Preset& p : bundle.filaments)
        if (p.is_visible && p.is_compatible && !p.is_default
            && MaterialAdvisor::detect_filament_family(p.config) == analysis.loaded_material)
            return p.name;
    return {};
}

} // namespace BambuSmartPrint
} // namespace Slic3r
