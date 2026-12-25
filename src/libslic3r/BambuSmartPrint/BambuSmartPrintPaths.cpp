#include "BambuSmartPrintPaths.hpp"

#include "libslic3r/Utils.hpp"

#include <boost/filesystem.hpp>
#include <boost/log/trivial.hpp>
#include <boost/nowide/cstdio.hpp>
#include <boost/nowide/fstream.hpp>
#include <boost/system/error_code.hpp>

#include <cstdio>
#ifndef _WIN32
#include <fcntl.h>
#include <unistd.h>
#endif

namespace Slic3r {
namespace BambuSmartPrint {

namespace fs = boost::filesystem;

// Copies what is missing in "to"; files that are already there are never touched.
static void copy_missing(const fs::path& from, const fs::path& to)
{
    fs::create_directories(to);
    for (fs::directory_iterator it(from), end; it != end; ++it) {
        const fs::path dest = to / it->path().filename();
        if (fs::is_directory(it->path()))
            copy_missing(it->path(), dest);
        else if (it->path().extension() != ".tmp" && !fs::exists(dest))
            fs::copy_file(it->path(), dest);
    }
}

void migrate_legacy_smart_print_data(const std::string& parent_dir, const std::string& target_dir)
{
    const fs::path target = target_dir;
    const fs::path marker = target / SMART_PRINT_MIGRATED_MARKER;
    try {
        fs::create_directories(target);
        if (fs::exists(marker))
            return;
        for (const char* legacy_app : { "Verslicer", "orca-slicer", "BambuStudio" }) {
            const fs::path legacy = fs::path(parent_dir) / legacy_app / "bambu_smart_print";
            // On a case-insensitive disk "Verslicer" and "verslicer" are the same folder.
            if (fs::is_directory(legacy) && !fs::equivalent(legacy, target))
                copy_missing(legacy, target);
        }
    } catch (const std::exception& e) {
        BOOST_LOG_TRIVIAL(warning) << "BambuSmartPrint: data migration incomplete: " << e.what();
    }
    // Once only: data the user deletes later must not come back from the old folder.
    boost::nowide::ofstream(marker.string()) << "1";
}

static std::string& data_dir_override()
{
    static std::string s;
    return s;
}

std::string smart_print_data_dir()
{
    if (!data_dir_override().empty())
        return data_dir_override();
    return (fs::path(data_dir()) / "bambu_smart_print").string();
}

void set_smart_print_data_dir_override(const std::string& path)
{
    data_dir_override() = path;
}

void clear_smart_print_data_dir_override()
{
    data_dir_override().clear();
}

std::string user_error_catalog_path()
{
    return (fs::path(smart_print_data_dir()) / "error_catalog.json").string();
}

bool atomic_write_text_file(const std::string& path, const std::string& contents)
{
    const std::string tmp = path + ".tmp";
    boost::system::error_code ec;

    std::FILE* file = boost::nowide::fopen(tmp.c_str(), "wb");
    if (!file)
        return false;
    bool ok = std::fwrite(contents.data(), 1, contents.size(), file) == contents.size() && std::fflush(file) == 0;
    // The new file must be on disk before it takes the place of the old one.
#ifdef __APPLE__
    ok = ok && (::fcntl(fileno(file), F_FULLFSYNC) == 0 || ::fsync(fileno(file)) == 0);
#elif !defined(_WIN32)
    ok = ok && ::fsync(fileno(file)) == 0;
#endif
    ok = std::fclose(file) == 0 && ok; // a full disk can show up only here
    if (ok) {
        fs::rename(tmp, path, ec); // replaces the old file in one step
        ok = !ec;
    }
    if (!ok)
        fs::remove(tmp, ec);
    return ok;
}

void ensure_smart_print_storage_ready()
{
    static bool done = false;
    if (done)
        return;
    done = true;
    migrate_legacy_smart_print_data(fs::path(data_dir()).parent_path().string(), smart_print_data_dir());
}

} // namespace BambuSmartPrint
} // namespace Slic3r
