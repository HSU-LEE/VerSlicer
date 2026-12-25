#include "OrcaProfileMapper.hpp"
#include "ConfigSnapshot.hpp"

#include <boost/algorithm/string.hpp>

#include <cmath>

namespace Slic3r {
namespace BambuSmartPrint {

ProfileApplyResult OrcaProfileMapper::map_auto_result_to_config(const DynamicPrintConfig& base,
                                                                const AutoSettingsResult& auto_result)
{
    ProfileApplyResult out;
    out.merged_config = auto_result.config_delta;
    out.applied = ConfigSnapshot::diff(base, out.merged_config);
    out.summary = auto_result.summary;
    if (out.applied.empty() && !auto_result.changes.empty())
        out.applied = auto_result.changes;
    for (const SettingChange& ch : auto_result.changes) {
        if (!ch.key.empty() && !base.has(ch.key) && !out.merged_config.has(ch.key))
            out.skipped_keys.push_back(ch.key);
    }
    return out;
}

std::string OrcaProfileMapper::suggest_printer_preset_name(const PresetBundle& bundle,
                                                           const std::string& printer_model, double nozzle_mm)
{
    if (printer_model.empty())
        return {};

    std::string best;
    int         best_score = 0;
    for (const Preset& p : bundle.printers) {
        if (!p.is_visible)
            continue;
        const auto* model  = p.config.option<ConfigOptionString>("printer_model");
        const auto* nozzle = p.config.option<ConfigOptionFloats>("nozzle_diameter");
        if (!model || !boost::iequals(model->value, printer_model))
            continue;
        const double mm    = nozzle && !nozzle->values.empty() ? nozzle->values.front() : 0.;
        const int    score = 1 + (std::abs(mm - nozzle_mm) < 0.01 ? 4 : 0) + (std::abs(mm - 0.4) < 0.01 ? 2 : 0)
            + (p.is_system ? 1 : 0);
        if (score > best_score) {
            best_score = score;
            best       = p.name;
        }
    }
    return best;
}

} // namespace BambuSmartPrint
} // namespace Slic3r
