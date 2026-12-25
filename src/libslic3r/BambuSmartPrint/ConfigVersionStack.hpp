#ifndef slic3r_ConfigVersionStack_hpp_
#define slic3r_ConfigVersionStack_hpp_

#include "BambuSmartPrintTypes.hpp"
#include "libslic3r/PrintConfig.hpp"
#include <deque>
#include <string>
#include <vector>

namespace Slic3r {
namespace BambuSmartPrint {

// One setting as it was before a change, and where it lives.
struct ConfigVersionChange {
    std::string key;
    std::string scope;     // "print", "filament", "printer", "plate" or "object"
    std::string preset;    // name of the preset that was edited (print, filament, printer)
    size_t      object_id{ 0 }; // "object" only; valid until the project is closed
    bool        was_set{ true }; // false: the key did not exist there before
    std::string old_value;
};

struct ConfigVersionEntry {
    std::string id;
    int64_t     timestamp_utc_ms{ 0 };
    std::string label;
    std::string printer_id;
    int         plate_index{ -1 };
    std::vector<ConfigVersionChange> changes; // what to put back
    DynamicPrintConfig config; // entries pushed as a whole config (no changes list): the settings before the change
};

class ConfigVersionStack
{
public:
    static ConfigVersionStack& instance();

    void load();
    bool save();

    void push(const std::string& label, const std::string& printer_id, int plate_index,
              const DynamicPrintConfig& config);
    // Preferred form: only what a change really wrote. Nothing is stored when the list is empty.
    void push(const std::string& label, const std::string& printer_id, int plate_index,
              std::vector<ConfigVersionChange> changes);
    bool pop(ConfigVersionEntry* out);
    bool peek(ConfigVersionEntry* out) const;
    size_t size() const;
    void clear();

private:
    ConfigVersionStack() = default;
    static constexpr size_t kMaxEntries = 32;
    void append(ConfigVersionEntry e);
    std::deque<ConfigVersionEntry> m_stack;
};

} // namespace BambuSmartPrint
} // namespace Slic3r

#endif
