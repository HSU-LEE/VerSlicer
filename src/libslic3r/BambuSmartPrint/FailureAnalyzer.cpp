#include "FailureAnalyzer.hpp"
#include "BambuErrorCatalog.hpp"
#include "SettingsOptimizer.hpp"

namespace Slic3r {
namespace BambuSmartPrint {

FailureDiagnosis FailureAnalyzer::analyze_record(const PrintFailureRecord& record)
{
    FailureDiagnosis d = BambuErrorCatalog::diagnose(
        record.mc_print_error_code, record.print_error, record.hms_codes);

    std::vector<std::string> hms_causes;
    for (const std::string& c : d.likely_causes) {
        if (c.size() >= 4 && c.compare(0, 4, "HMS:") == 0)
            hms_causes.push_back(c);
    }

    const FailureCategory before = d.category;
    // No code at all: an early stop is most often the first layer. This is a guess (confidence stays low),
    // so nothing is learned from it.
    if (d.category == FailureCategory::Unknown && record.print_error == 0 && record.mc_print_error_code == 0
        && hms_causes.empty() && record.mc_print_percent < 15)
        d.category = FailureCategory::Adhesion;

    if (d.category != before) {
        d.recommended_fixes.clear();
        d.likely_causes.clear();
        BambuErrorCatalog::apply_category_fixes(d);
        for (const std::string& h : hms_causes)
            d.likely_causes.push_back(h);
    }

    return d;
}

} // namespace BambuSmartPrint
} // namespace Slic3r
