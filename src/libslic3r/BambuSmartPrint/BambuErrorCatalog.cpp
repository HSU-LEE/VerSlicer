#include "BambuErrorCatalog.hpp"
#include "BambuSmartPrintJson.hpp"
#include "BambuSmartPrintPaths.hpp"

#include "libslic3r/I18N.hpp"
#include "libslic3r/Utils.hpp"
#include "nlohmann/json.hpp"

#include <boost/filesystem.hpp>
#include <boost/nowide/fstream.hpp>
#include <cstdio>
#include <map>
#include <unordered_map>

namespace Slic3r {
namespace BambuSmartPrint {

using json = nlohmann::json;
namespace fs = boost::filesystem;

static void apply_category_fixes_impl(FailureDiagnosis& d)
{
    switch (d.category) {
    case FailureCategory::Adhesion:
        d.likely_causes.push_back("Bed temperature too low for material");
        d.likely_causes.push_back("Build plate not clean or wrong plate type");
        d.recommended_fixes.push_back({ "brim_type", "", "outer_only", "Improve first-layer adhesion" });
        d.recommended_fixes.push_back({ "brim_width", "", "5", "Wider brim for stability" });
        d.recommended_fixes.push_back({ "initial_layer_speed", "", "30", "Slower first layer" });
        break;
    case FailureCategory::Filament:
        d.likely_causes.push_back("Too little retraction or damp filament");
        d.recommended_fixes.push_back({ "retraction_length", "", "+0.5", "Slightly increase retraction" });
        break;
    case FailureCategory::Temperature:
        d.likely_causes.push_back("Nozzle or bed temperature out of range");
        d.recommended_fixes.push_back({ "nozzle_temperature", "", "+5", "Raise nozzle temperature slightly" });
        d.recommended_fixes.push_back({ "bed_temperature", "", "+5", "Raise bed temperature slightly" });
        break;
    case FailureCategory::Mechanical:
        d.likely_causes.push_back("Obstruction or belt tension issue");
        d.recommended_fixes.push_back({ "initial_layer_speed", "", "25", "Reduce speed after mechanical recovery" });
        break;
    case FailureCategory::Network:
        d.likely_causes.push_back("LAN or cloud connection interrupted");
        d.description = d.description.empty() ? "Network-related print interruption." : d.description;
        break;
    case FailureCategory::FilamentFeed:
        d.likely_causes.push_back("Empty or tangled spool, or a blocked filament path");
        break;
    case FailureCategory::Hardware:
        d.likely_causes.push_back("A part of the printer needs attention; print settings do not cause this");
        break;
    case FailureCategory::UserCancelled:
        d.likely_causes.push_back("Print stopped by user");
        d.description = d.description.empty() ? "The job was cancelled before completion." : d.description;
        break;
    default:
        if (d.title.empty())
            d.title = "Unknown print failure";
        if (d.description.empty())
            d.description = "No specific Bambu error mapping; applied general heuristics.";
        d.likely_causes.push_back("Review printer HMS panel and recent changes");
        break;
    }
}

struct McErrorEntry {
    FailureCategory category;
    std::string title;
    std::string description;
    std::string title_ko;
    std::string description_ko;
    std::string action_line;
    std::string action_line_ko;
};

struct CatalogData {
    std::unordered_map<int, McErrorEntry> mc_errors;
    std::map<std::string, FailureCategory> hms_prefixes;
};

// Codes start with the module that reports them, so only the beginning counts; the longest match wins.
static FailureCategory category_from_prefix(const std::string& code, const CatalogData& data)
{
    FailureCategory best     = FailureCategory::Unknown;
    size_t          best_len = 0;
    for (const auto& kv : data.hms_prefixes)
        if (kv.first.size() > best_len && code.compare(0, kv.first.size(), kv.first) == 0) {
            best     = kv.second;
            best_len = kv.first.size();
        }
    return best;
}

static void merge_catalog_json(CatalogData& data, const fs::path& p)
{
    if (!fs::exists(p))
        return;
    try {
        boost::nowide::ifstream ifs(p.string());
        json root;
        ifs >> root;
        if (root.contains("mc_errors")) {
            for (auto it = root["mc_errors"].begin(); it != root["mc_errors"].end(); ++it) {
                const int code = int(std::stoul(it.key(), nullptr, 0)); // decimal or 0x...
                const json& v = it.value();
                McErrorEntry e;
                e.category = failure_category_from_key(v.value("category", "unknown"));
                e.title = v.value("title", "");
                e.description = v.value("description", "");
                e.title_ko = v.value("title_ko", "");
                e.description_ko = v.value("description_ko", "");
                e.action_line = v.value("action", "");
                e.action_line_ko = v.value("action_ko", "");
                data.mc_errors[code] = std::move(e);
            }
        }
        if (root.contains("hms_prefixes")) {
            for (auto it = root["hms_prefixes"].begin(); it != root["hms_prefixes"].end(); ++it)
                data.hms_prefixes[it.key()] = failure_category_from_key(it.value().get<std::string>());
        }
    } catch (...) {}
}

static bool& prefer_korean_ui_flag()
{
    static bool v = false;
    return v;
}

void BambuErrorCatalog::set_prefer_korean_ui(bool prefer_ko)
{
    prefer_korean_ui_flag() = prefer_ko;
}

bool BambuErrorCatalog::prefer_korean_ui()
{
    return prefer_korean_ui_flag();
}

static void localize_diagnosis(FailureDiagnosis& d, const McErrorEntry& e)
{
    if (prefer_korean_ui_flag() && !e.title_ko.empty())
        d.title = e.title_ko;
    else if (!e.title.empty())
        d.title = I18N::translate(e.title);
    if (prefer_korean_ui_flag() && !e.description_ko.empty())
        d.description = e.description_ko;
    else if (!e.description.empty())
        d.description = I18N::translate(e.description);
    if (prefer_korean_ui_flag() && !e.action_line_ko.empty())
        d.action_line = e.action_line_ko;
    else if (!e.action_line.empty())
        d.action_line = I18N::translate(e.action_line);
}

static void fill_default_action_line(FailureDiagnosis& d)
{
    if (!d.action_line.empty())
        return;
    switch (d.category) {
    case FailureCategory::Adhesion:
        d.action_line = _u8L("Check the bed temperature and brim, then print again");
        break;
    case FailureCategory::Filament:
    case FailureCategory::FilamentFeed:
        d.action_line = _u8L("Check the filament and its path, then print again");
        break;
    case FailureCategory::Temperature:
        d.action_line = _u8L("Check the nozzle and bed temperatures, then print again");
        break;
    case FailureCategory::Network:
        d.action_line = _u8L("Restore the network connection, then print again");
        break;
    default:
        d.action_line = _u8L("Check the printer screen, then print again");
        break;
    }
}

static CatalogData load_catalog()
{
    CatalogData data;
    merge_catalog_json(data, fs::path(resources_dir()) / "bambu_smart_print" / "error_catalog.json");
    merge_catalog_json(data, fs::path(user_error_catalog_path()));
    return data;
}

static CatalogData& catalog_data()
{
    static CatalogData data = load_catalog();
    return data;
}

void BambuErrorCatalog::reload_user_catalog()
{
    catalog_data() = load_catalog();
}

bool BambuErrorCatalog::is_cancel_code(int print_error)
{
    // "The task was canceled." / "Printing was cancelled." The printer ends such jobs as FAILED.
    return print_error == 0x0300400C || print_error == 0x0500400E;
}

// The way the printer shows it: 0300-400C
static std::string display_code(int code)
{
    char buf[16];
    std::snprintf(buf, sizeof(buf), "%04X-%04X", (unsigned(code) >> 16) & 0xFFFF, unsigned(code) & 0xFFFF);
    return buf;
}

FailureDiagnosis BambuErrorCatalog::diagnose(int mc_print_error_code, int print_error, const std::vector<std::string>& hms_codes)
{
    const CatalogData& cat = catalog_data();
    FailureDiagnosis d;
    d.confidence = 0.55f;

    auto it = cat.mc_errors.find(print_error);
    if (it == cat.mc_errors.end())
        it = cat.mc_errors.find(mc_print_error_code);
    if (it != cat.mc_errors.end()) {
        d.category = it->second.category;
        localize_diagnosis(d, it->second);
        d.confidence = 0.85f;
    } else if (is_cancel_code(print_error)) {
        d.category   = FailureCategory::UserCancelled;
        d.title      = "Print cancelled";
        d.confidence = 0.85f;
    } else if (const int code = print_error != 0 ? print_error : mc_print_error_code; code != 0) {
        char hex[16];
        std::snprintf(hex, sizeof(hex), "%08X", unsigned(code));
        d.category    = category_from_prefix(hex, cat);
        d.title       = "Print error " + display_code(code);
        d.description = "The printer stopped with error code " + display_code(code) + ".";
    }

    for (const std::string& hms : hms_codes) {
        FailureCategory hc = category_from_prefix(hms, cat);
        if (hc != FailureCategory::Unknown && d.category == FailureCategory::Unknown)
            d.category = hc;
        d.likely_causes.push_back("HMS: " + hms);
    }

    apply_category_fixes_impl(d);
    if (d.title.empty())
        d.title = "Print failed";
    fill_default_action_line(d);
    return d;
}

void BambuErrorCatalog::apply_category_fixes(FailureDiagnosis& d)
{
    apply_category_fixes_impl(d);
}

} // namespace BambuSmartPrint
} // namespace Slic3r
