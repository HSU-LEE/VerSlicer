#include "SafeModeGuard.hpp"
#include "ConfigSnapshot.hpp"
#include "ConfigOptionRead.hpp"

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <sstream>

namespace Slic3r {
namespace BambuSmartPrint {

namespace {

static bool s_safe_mode_enabled = true;

static bool is_temp_key(const std::string& key)
{
    return key.find("temperature") != std::string::npos || key.find("plate_temp") != std::string::npos;
}

// Fan "speeds" are cooling, not motion.
static bool is_fan_key(const std::string& key) { return key.find("fan") != std::string::npos; }

static bool is_speed_key(const std::string& key) { return key.find("speed") != std::string::npos; }

// Numbers of a serialized option, "200" or "210,220,nil" (nil = NaN).
static std::vector<float> parse_floats(const std::string& s)
{
    std::vector<float> out;
    std::stringstream  ss(s);
    for (std::string item; std::getline(ss, item, ',');) {
        char*       end = nullptr;
        const float v   = std::strtof(item.c_str(), &end);
        out.push_back(end == item.c_str() ? NAN : v);
    }
    return out;
}

static bool within_percent_delta(float old_v, float new_v, float max_pct)
{
    if (old_v <= 0.f) return true;
    const float pct = std::abs(new_v - old_v) / old_v * 100.f;
    return pct <= max_pct;
}

static bool option_is_numeric_scalar(const DynamicPrintConfig& cfg, const std::string& key)
{
    if (!cfg.has(key))
        return false;
    const ConfigOption* opt = cfg.option(key);
    if (!opt)
        return false;
    return dynamic_cast<const ConfigOptionFloat*>(opt) != nullptr
        || dynamic_cast<const ConfigOptionFloats*>(opt) != nullptr
        || dynamic_cast<const ConfigOptionInt*>(opt) != nullptr
        || dynamic_cast<const ConfigOptionInts*>(opt) != nullptr
        || dynamic_cast<const ConfigOptionPercent*>(opt) != nullptr
        || dynamic_cast<const ConfigOptionPercents*>(opt) != nullptr;
}

} // namespace

bool SafeModeGuard::is_enabled()
{
    return s_safe_mode_enabled;
}

void SafeModeGuard::set_enabled(bool on)
{
    s_safe_mode_enabled = on;
}

bool SafeModeGuard::requires_user_approval(const SettingChange& change, const DynamicPrintConfig& before)
{
    if (!is_enabled()) return false;
    const bool temp  = is_temp_key(change.key);
    const bool speed = is_speed_key(change.key);
    if (!temp && !speed)
        return false;

    if (!before.has(change.key))
        return true;

    // Temperature/speed options are often coInts/coFloats — opt_float() would AV on wrong type.
    if (!option_is_numeric_scalar(before, change.key))
        return false;

    const std::vector<float> old_v = parse_floats(before.option(change.key)->serialize());
    const std::vector<float> new_v = parse_floats(change.new_value);
    for (size_t i = 0; i < new_v.size() && !old_v.empty(); ++i) {
        const float o = old_v[std::min(i, old_v.size() - 1)];
        const float n = new_v[i];
        if (std::isnan(o) || std::isnan(n) || o == n)
            continue;
        if (temp) {
            if (!within_percent_delta(o, n, 15.f))
                return true;
        } else if (n > o * 1.35f) {
            return true;
        } else if (is_fan_key(change.key)) {
            if (!within_percent_delta(o, n, 40.f))
                return true;
        } else if (n <= 0.f) {
            return true; // slower motion is safe, but 0 means "no limit" for these settings
        }
    }
    return false;
}

SafeModeResult SafeModeGuard::apply(const DynamicPrintConfig& before, const DynamicPrintConfig& proposed)
{
    SafeModeResult out;
    out.config = proposed;
    if (!is_enabled())
        return out;

    try {
        const std::vector<SettingChange> changes = ConfigSnapshot::diff(before, proposed);
        for (const SettingChange& ch : changes) {
            if (ch.key.empty())
                continue;
            if (!requires_user_approval(ch, before))
                continue;

            SettingChange blocked = ch;
            blocked.reason = "Safe mode: change exceeds allowed limits";
            out.blocked_changes.push_back(blocked);
            out.had_blocks = true;

            if (before.has(ch.key) && !ch.old_value.empty()) {
                try {
                    out.config.set_deserialize_strict(ch.key, ch.old_value);
                } catch (...) {
                    out.warnings.push_back("Could not restore " + ch.key);
                }
            }
        }
    } catch (const std::exception& ex) {
        out.warnings.push_back(std::string("Safe mode skipped: ") + ex.what());
        out.config = proposed;
        out.blocked_changes.clear();
        out.had_blocks = false;
    } catch (...) {
        out.warnings.push_back("Safe mode skipped due to an internal error");
        out.config = proposed;
        out.blocked_changes.clear();
        out.had_blocks = false;
    }

    if (out.had_blocks)
        out.warnings.push_back("Some aggressive temperature/speed changes were blocked. Disable Safe mode in Smart Print to allow them.");
    return out;
}

} // namespace BambuSmartPrint
} // namespace Slic3r
