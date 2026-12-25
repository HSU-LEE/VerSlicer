#ifndef slic3r_OrcaProfileMapper_hpp_
#define slic3r_OrcaProfileMapper_hpp_

#include "BambuSmartPrintTypes.hpp"
#include "libslic3r/PresetBundle.hpp"
#include <string>

namespace Slic3r {
namespace BambuSmartPrint {

struct ProfileApplyResult {
    DynamicPrintConfig merged_config;
    std::vector<SettingChange> applied;
    std::vector<std::string> skipped_keys;
    std::string summary;
};

class OrcaProfileMapper
{
public:
    // Merge AI/auto deltas onto Orca print+plate config (same keys as Plater apply).
    static ProfileApplyResult map_auto_result_to_config(const DynamicPrintConfig& base,
                                                        const AutoSettingsResult& auto_result);

    // Installed preset for a printer model by its name in the profiles ("Bambu Lab P1S"), preferring the
    // given nozzle, then 0.4 mm. Empty when none is installed.
    static std::string suggest_printer_preset_name(const PresetBundle& bundle, const std::string& printer_model,
                                                   double nozzle_mm = 0.4);
};

} // namespace BambuSmartPrint
} // namespace Slic3r

#endif
