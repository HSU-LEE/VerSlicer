#ifndef slic3r_BambuErrorCatalog_hpp_
#define slic3r_BambuErrorCatalog_hpp_

#include "BambuSmartPrintTypes.hpp"
#include <string>

namespace Slic3r {
namespace BambuSmartPrint {

struct ErrorCatalogEntry {
    FailureCategory category;
    const char*     title;
    const char*     description;
};

class BambuErrorCatalog
{
public:
    static void set_prefer_korean_ui(bool prefer_ko);
    static bool prefer_korean_ui();
    /** Did the user stop the print? The printer reports that as a failure with one of these codes. */
    static bool is_cancel_code(int print_error);
    /** print_error is the code the printer shows; mc_print_error_code is only used when that is unknown. */
    static FailureDiagnosis diagnose(int mc_print_error_code, int print_error, const std::vector<std::string>& hms_codes);
    // Fills likely_causes and recommended_fixes for d.category (used after heuristic reclassification).
    static void apply_category_fixes(FailureDiagnosis& d);
    static void reload_user_catalog();
};

} // namespace BambuSmartPrint
} // namespace Slic3r

#endif
