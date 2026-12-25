#ifndef slic3r_BambuSmartPrintConfigOptionRead_hpp_
#define slic3r_BambuSmartPrintConfigOptionRead_hpp_

#include "libslic3r/PrintConfig.hpp"

#include <functional>
#include <string>
#include <vector>

namespace Slic3r {
namespace BambuSmartPrint {

float config_get_float(const DynamicPrintConfig& cfg, const std::string& key, float fallback = 0.f);
int   config_get_int(const DynamicPrintConfig& cfg, const std::string& key, int fallback = 0);
bool  config_get_bool(const DynamicPrintConfig& cfg, const std::string& key, bool fallback = false);

// "bed_temperature" and "retraction_length" are names Smart Print uses for a lesson, not settings that
// can be applied: the first is stored per build plate type, the second as a filament override.
// Returns the options to change for such a name (or the name itself when the config has it).
std::vector<std::string> smart_print_option_keys(const DynamicPrintConfig& cfg, const std::string& name);
// The reverse: "hot_plate_temp" -> "bed_temperature". Other keys are returned unchanged.
std::string smart_print_lesson_name(const std::string& option_key);

// Adds delta to a numeric option, element by element for lists. The result stays inside lo..hi, but a
// value already outside is never pushed back in: a delta only moves a value its own way.
// Unset ("nil") elements and plate temperatures of 0 (plate not supported) are left alone.
// Returns true when something changed.
bool config_shift(DynamicPrintConfig& cfg, const std::string& key, double delta, double lo, double hi);
// The same with a delta for each entry of a list; an entry with delta 0 is left alone.
bool config_shift(DynamicPrintConfig& cfg, const std::string& key, const std::function<double(size_t)>& delta, double lo, double hi);

// Writes an option taken from a full config (all filaments of the project joined) into the preset of
// one filament. filament_idx is its 0-based position in the project. True when the preset changed.
bool config_set_filament_option(DynamicPrintConfig& preset, const DynamicPrintConfig& full_before,
                                const DynamicPrintConfig& full_after, const std::string& key,
                                size_t filament_idx, size_t filament_count);

} // namespace BambuSmartPrint
} // namespace Slic3r

#endif
