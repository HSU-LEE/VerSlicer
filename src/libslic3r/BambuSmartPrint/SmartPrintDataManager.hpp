#ifndef slic3r_SmartPrintDataManager_hpp_
#define slic3r_SmartPrintDataManager_hpp_

#include <string>

namespace Slic3r {
namespace BambuSmartPrint {

struct SmartPrintDataExportResult {
    bool        ok{ false };
    std::string path;
    std::string error;
};

struct SmartPrintDataImportResult {
    bool        ok{ false };
    std::string error;
    int         files_copied{ 0 };
};

SmartPrintDataExportResult export_backup_folder(const std::string& parent_dir);
// merge: keep everything here and add what is only in the backup. Otherwise the backup replaces the data here.
// Nothing is changed when the backup cannot be read.
SmartPrintDataImportResult import_backup_folder(const std::string& backup_dir, bool merge = true);

// Removes every Smart Print file on this computer and forgets it in memory. False when a file could not be deleted.
bool delete_all_smart_print_data(std::string* error_out = nullptr);

bool append_user_mc_error(int mc_code, const std::string& category, const std::string& title,
                            const std::string& description, std::string* error_out = nullptr);

} // namespace BambuSmartPrint
} // namespace Slic3r

#endif
