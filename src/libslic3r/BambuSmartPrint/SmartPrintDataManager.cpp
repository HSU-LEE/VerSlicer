#include "SmartPrintDataManager.hpp"
#include "BambuSmartPrintPaths.hpp"
#include "BambuErrorCatalog.hpp"
#include "ConfigVersionStack.hpp"
#include "FailureDatabase.hpp"
#include "PrinterLearningStore.hpp"

#include "libslic3r/Utils.hpp"
#include "nlohmann/json.hpp"

#include <boost/filesystem.hpp>
#include <boost/nowide/fstream.hpp>
#include <chrono>
#include <ctime>
#include <map>

namespace Slic3r {
namespace BambuSmartPrint {

namespace fs = boost::filesystem;
using json = nlohmann::json;

static std::string timestamp_folder()
{
    const auto now = std::chrono::system_clock::now();
    const std::time_t t = std::chrono::system_clock::to_time_t(now);
    char buf[32];
    std::strftime(buf, sizeof(buf), "%Y%m%d_%H%M%S", std::localtime(&t));
    return std::string("bambu_smart_print_") + buf;
}

SmartPrintDataExportResult export_backup_folder(const std::string& parent_dir)
{
    SmartPrintDataExportResult r;
    try {
        const fs::path dest = fs::path(parent_dir) / timestamp_folder();
        fs::create_directories(dest);
        const fs::path src = smart_print_data_dir();
        if (fs::exists(src))
            fs::copy(src, dest / "data", fs::copy_options::recursive | fs::copy_options::overwrite_existing);
        const std::string catalog = user_error_catalog_path();
        if (fs::exists(catalog))
            fs::copy_file(catalog, dest / "error_catalog.json", fs::copy_options::overwrite_existing);
        r.path = dest.string();
        r.ok   = true;
    } catch (const std::exception& e) {
        r.error = e.what();
    }
    return r;
}

static json read_json(const fs::path& path)
{
    boost::nowide::ifstream ifs(path.string());
    json root;
    ifs >> root; // throws when damaged
    return root;
}

SmartPrintDataImportResult import_backup_folder(const std::string& backup_dir, bool merge)
{
    SmartPrintDataImportResult r;
    try {
        const fs::path root(backup_dir);
        const fs::path src  = fs::exists(root / "data") ? root / "data" : root;
        const fs::path dest = smart_print_data_dir();
        fs::create_directories(dest);
        if (!fs::is_directory(src) || (!fs::exists(src / "history.json") && !fs::exists(src / "learning.json"))) {
            r.error = "Backup folder does not contain Smart Print data.";
            return r;
        }
        if (fs::equivalent(src, dest)) {
            r.error = "This is the folder Smart Print already uses.";
            return r;
        }

        // Read the whole backup before anything here is changed.
        std::map<std::string, json> files;
        for (const char* name : { "history.json", "learning.json", "error_catalog.json", "auto_settings_rules.json" })
            if (fs::exists(src / name))
                files[name] = read_json(src / name);
        if (!files.count("error_catalog.json") && fs::exists(root / "error_catalog.json"))
            files["error_catalog.json"] = read_json(root / "error_catalog.json");

        auto write = [&](const std::string& name, const json& content) {
            if (!atomic_write_text_file((dest / name).string(), content.dump(2)))
                throw std::runtime_error("Could not write " + name);
        };
        if (merge) {
            if (files.count("history.json") && !FailureDatabase::instance().merge_file((src / "history.json").string()))
                throw std::runtime_error(FailureDatabase::instance().last_save_error());
            if (files.count("learning.json") && !PrinterLearningStore::instance().merge_file((src / "learning.json").string()))
                throw std::runtime_error(PrinterLearningStore::instance().last_save_error());
            if (files.count("error_catalog.json")) {
                const std::string own  = user_error_catalog_path();
                json              both = fs::exists(own) ? read_json(own) : json::object();
                for (const char* part : { "mc_errors", "hms_prefixes" }) {
                    const json& add = files["error_catalog.json"];
                    if (!add.contains(part))
                        continue;
                    if (!both.contains(part))
                        both[part] = json::object();
                    for (auto it = add[part].begin(); it != add[part].end(); ++it)
                        if (!both[part].contains(it.key()))
                            both[part][it.key()] = it.value();
                }
                write("error_catalog.json", both);
            }
        } else {
            for (const char* name : { "history.json", "learning.json", "error_catalog.json", "auto_settings_rules.json" })
                if (files.count(name))
                    write(name, files[name]);
                else
                    fs::remove(dest / name);
            fs::remove_all(dest / "failure_logs");
            // The undo list describes the settings of this computer, not of the backup.
            ConfigVersionStack::instance().clear();
            FailureDatabase::instance().load();
            PrinterLearningStore::instance().load();
        }
        r.files_copied = int(files.size());

        if (fs::is_directory(src / "failure_logs")) {
            fs::create_directories(dest / "failure_logs");
            fs::copy(src / "failure_logs", dest / "failure_logs", fs::copy_options::recursive | fs::copy_options::skip_existing);
        }
        BambuErrorCatalog::reload_user_catalog();
        r.ok = true;
    } catch (const std::exception& e) {
        r.error = e.what();
    }
    return r;
}

bool delete_all_smart_print_data(std::string* error_out)
{
    FailureDatabase::instance().clear_all_data();
    PrinterLearningStore::instance().clear_all_data();
    ConfigVersionStack::instance().clear();

    // Failure logs, damaged copies, rules, catalog: everything except the note that old data was already imported.
    std::string error;
    boost::system::error_code ec;
    for (fs::directory_iterator it(smart_print_data_dir(), ec), end; !ec && it != end; it.increment(ec)) {
        if (it->path().filename() == SMART_PRINT_MIGRATED_MARKER)
            continue;
        boost::system::error_code failed;
        fs::remove_all(it->path(), failed);
        if (failed)
            error = it->path().string() + ": " + failed.message();
    }
    if (ec)
        error = ec.message();
    BambuErrorCatalog::reload_user_catalog();
    if (error_out)
        *error_out = error;
    return error.empty();
}

bool append_user_mc_error(int mc_code, const std::string& category, const std::string& title,
                          const std::string& description, std::string* error_out)
{
    if (mc_code <= 0) {
        if (error_out) *error_out = "Invalid MC error code.";
        return false;
    }
    const std::string path = user_error_catalog_path();
    try {
        json root;
        if (fs::exists(path)) {
            boost::nowide::ifstream ifs(path);
            ifs >> root;
        }
        if (!root.contains("mc_errors"))
            root["mc_errors"] = json::object();
        root["mc_errors"][std::to_string(mc_code)] = {
            { "category", category },
            { "title", title },
            { "description", description }
        };
        if (!atomic_write_text_file(path, root.dump(2)))
            throw std::runtime_error("Could not write catalog file.");
        BambuErrorCatalog::reload_user_catalog();
        return true;
    } catch (const std::exception& e) {
        if (error_out) *error_out = e.what();
        return false;
    }
}

} // namespace BambuSmartPrint
} // namespace Slic3r
