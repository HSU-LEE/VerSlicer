#include "ConfigOptionRead.hpp"

#include <algorithm>
#include <cmath>

namespace Slic3r {
namespace BambuSmartPrint {

float config_get_float(const DynamicPrintConfig& cfg, const std::string& key, float fallback)
{
    if (!cfg.has(key))
        return fallback;
    const ConfigOption* opt = cfg.option(key);
    if (!opt)
        return fallback;
    if (auto* f = dynamic_cast<const ConfigOptionFloat*>(opt))
        return float(f->value);
    if (auto* fs = dynamic_cast<const ConfigOptionFloats*>(opt)) {
        if (fs->values.empty())
            return fallback;
        return float(fs->get_at(0));
    }
    if (auto* i = dynamic_cast<const ConfigOptionInt*>(opt))
        return float(i->value);
    if (auto* is = dynamic_cast<const ConfigOptionInts*>(opt)) {
        if (is->values.empty())
            return fallback;
        return float(is->get_at(0));
    }
    if (auto* p = dynamic_cast<const ConfigOptionPercent*>(opt))
        return float(p->value);
    if (auto* ps = dynamic_cast<const ConfigOptionPercents*>(opt)) {
        if (ps->values.empty())
            return fallback;
        return float(ps->get_at(0));
    }
    return fallback;
}

int config_get_int(const DynamicPrintConfig& cfg, const std::string& key, int fallback)
{
    if (!cfg.has(key))
        return fallback;
    const ConfigOption* opt = cfg.option(key);
    if (!opt)
        return fallback;
    if (auto* i = dynamic_cast<const ConfigOptionInt*>(opt))
        return int(i->value);
    if (auto* is = dynamic_cast<const ConfigOptionInts*>(opt)) {
        if (is->values.empty())
            return fallback;
        return int(is->get_at(0));
    }
    return fallback;
}

bool config_get_bool(const DynamicPrintConfig& cfg, const std::string& key, bool fallback)
{
    if (!cfg.has(key))
        return fallback;
    const ConfigOption* opt = cfg.option(key);
    if (!opt)
        return fallback;
    if (auto* b = dynamic_cast<const ConfigOptionBool*>(opt))
        return b->value;
    if (auto* bs = dynamic_cast<const ConfigOptionBools*>(opt)) {
        if (bs->values.empty())
            return fallback;
        return bs->get_at(0);
    }
    return fallback;
}

namespace {

const std::vector<BedType>& bed_types()
{
    static const std::vector<BedType> types = { btSuperTack, btPC, btPCT, btEP, btPEI, btPTE };
    return types;
}

bool is_plate_temperature(const std::string& key)
{
    for (BedType t : bed_types())
        if (key == get_bed_temp_key(t) || key == get_bed_temp_1st_layer_key(t))
            return true;
    return false;
}

double shifted(double v, double delta, double lo, double hi)
{
    return delta < 0. ? std::min(v, std::max(lo, v + delta)) : std::max(v, std::min(hi, v + delta));
}

double round3(double v) { return std::round(v * 1000.) / 1000.; }

} // namespace

std::vector<std::string> smart_print_option_keys(const DynamicPrintConfig& cfg, const std::string& name)
{
    std::vector<std::string> keys;
    if (name == "bed_temperature") {
        // Only the plate in use, when the config says which one that is.
        const ConfigOption* bed = cfg.option("curr_bed_type");
        const int           cur = bed && bed->type() == coEnum ? bed->getInt() : 0;
        for (BedType t : bed_types()) {
            if (cur != 0 && cur != int(t))
                continue;
            for (const std::string& key : { get_bed_temp_key(t), get_bed_temp_1st_layer_key(t) })
                if (cfg.has(key))
                    keys.push_back(key);
        }
        return keys;
    }
    const std::string key = name == "retraction_length" && cfg.has("filament_retraction_length") ? "filament_retraction_length" : name;
    if (cfg.has(key))
        keys.push_back(key);
    return keys;
}

std::string smart_print_lesson_name(const std::string& option_key)
{
    if (option_key == "filament_retraction_length")
        return "retraction_length";
    return is_plate_temperature(option_key) ? "bed_temperature" : option_key;
}

bool config_shift(DynamicPrintConfig& cfg, const std::string& key, double delta, double lo, double hi)
{
    return config_shift(cfg, key, [delta](size_t) { return delta; }, lo, hi);
}

bool config_shift(DynamicPrintConfig& cfg, const std::string& key, const std::function<double(size_t)>& delta, double lo, double hi)
{
    ConfigOption* opt = cfg.option(key);
    if (opt == nullptr)
        return false;

    bool   changed = false;
    double by      = 0.; // delta of the entry at hand
    auto   shift   = [&](double v, bool whole) {
        const double n = whole ? std::round(shifted(v, by, lo, hi)) : round3(shifted(v, by, lo, hi));
        changed        = changed || std::abs(n - v) > 1e-6;
        return n;
    };

    if (auto* f = dynamic_cast<ConfigOptionSingle<double>*>(opt)) { // float and percent
        by = delta(0);
        if (by != 0. && (opt->type() == coFloat || opt->type() == coPercent))
            f->value = shift(f->value, false);
    } else if (auto* i = dynamic_cast<ConfigOptionSingle<int>*>(opt)) {
        by = delta(0);
        if (by != 0. && opt->type() == coInt)
            i->value = int(shift(i->value, true));
    } else if (auto* fs = dynamic_cast<ConfigOptionVector<double>*>(opt)) { // floats and percents
        const auto* printer = key == "filament_retraction_length" ? cfg.option<ConfigOptionFloats>("retraction_length") : nullptr;
        for (size_t n = 0; n < fs->values.size(); ++n) {
            by = delta(n);
            if (by == 0.)
                continue;
            if (!static_cast<const ConfigOptionVectorBase*>(opt)->is_nil(n))
                fs->values[n] = shift(fs->values[n], false);
            else if (printer && !printer->values.empty())
                // Not overridden by the filament: start from what the printer uses.
                fs->values[n] = shift(printer->values.front(), false);
        }
    } else if (auto* is = dynamic_cast<ConfigOptionVector<int>*>(opt)) {
        const bool plate = is_plate_temperature(key);
        for (size_t n = 0; n < is->values.size(); ++n) {
            by = delta(n);
            if (by != 0. && opt->type() == coInts && !static_cast<const ConfigOptionVectorBase*>(opt)->is_nil(n)
                && !(plate && is->values[n] <= 0))
                is->values[n] = int(shift(is->values[n], true));
        }
    }
    return changed;
}

bool config_set_filament_option(DynamicPrintConfig& preset, const DynamicPrintConfig& full_before,
                                const DynamicPrintConfig& full_after, const std::string& key,
                                size_t filament_idx, size_t filament_count)
{
    ConfigOption*       dst = preset.option(key);
    const ConfigOption* was = full_before.option(key);
    const ConfigOption* now = full_after.option(key);
    if (!dst || !now || filament_count == 0 || dst->type() != now->type())
        return false;
    const std::string old_text = dst->serialize();

    auto* dst_vec = dynamic_cast<ConfigOptionVectorBase*>(dst);
    if (!dst_vec) {
        dst->set(now);
        return dst->serialize() != old_text;
    }
    const auto* now_vec = static_cast<const ConfigOptionVectorBase*>(now);

    // The entries of the joined list that belong to this filament.
    std::vector<size_t> own;
    const auto*         owner = full_after.option<ConfigOptionInts>("filament_self_index");
    for (size_t i = 0; i < now_vec->size(); ++i) {
        const bool mine = owner && owner->values.size() == now_vec->size() ? owner->values[i] == int(filament_idx) + 1
            : now_vec->size() % filament_count == 0 && i / (now_vec->size() / filament_count) == filament_idx;
        if (mine)
            own.push_back(i);
    }

    if (own.size() == dst_vec->size()) {
        for (size_t i = 0; i < own.size(); ++i)
            dst_vec->set_at(now, i, own[i]);
    } else if (was && was->type() == now->type() && static_cast<const ConfigOptionVectorBase*>(was)->size() == now_vec->size()) {
        // The preset holds more nozzle variants than the joined list: change the ones with the old value.
        const std::vector<std::string> dst_values = dst_vec->vserialize();
        const std::vector<std::string> was_values = static_cast<const ConfigOptionVectorBase*>(was)->vserialize();
        for (size_t d = 0; d < dst_values.size(); ++d)
            for (size_t i : own)
                if (dst_values[d] == was_values[i]) {
                    dst_vec->set_at(now, d, i);
                    break;
                }
    }
    return dst->serialize() != old_text;
}

} // namespace BambuSmartPrint
} // namespace Slic3r
