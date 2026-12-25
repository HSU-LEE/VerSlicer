#ifndef slic3r_AssistantPresetPick_hpp_
#define slic3r_AssistantPresetPick_hpp_

#include "libslic3r/PresetBundle.hpp"

#include <boost/algorithm/string.hpp>

#include <algorithm>
#include <cctype>
#include <optional>
#include <string>
#include <utility>
#include <vector>

namespace Slic3r { namespace GUI {

/** The saved preset a select_preset action means, or why there is none. */
struct AssistantPresetPick
{
    std::string name;  // exact name, empty when nothing fits
    std::string error; // for the model: what is wrong and which names it can use
};

inline PresetCollection& assistant_preset_collection(PresetBundle& bundle, const std::string& kind)
{
    if (kind == "filament")
        return bundle.filaments;
    return kind == "printer" ? static_cast<PresetCollection&>(bundle.printers) : bundle.prints;
}

/** The app selects some other preset (or crashes, for a printer) when a name is not in its list,
 *  so only a preset the user could pick there is accepted. filament_index: which filament to switch. */
inline AssistantPresetPick pick_assistant_preset(PresetBundle& bundle, const std::string& kind, const std::string& wanted,
                                                 std::optional<double> filament_index = {})
{
    AssistantPresetPick out;
    const int           slots = static_cast<int>(bundle.filament_presets.size());
    if (kind == "filament" && slots > 1 && (!filament_index || *filament_index < 0 || *filament_index >= slots)) {
        out.error = "select_preset: say which filament with filament_index:";
        for (int i = 0; i < slots; ++i)
            out.error += (i ? ", " : " ") + std::to_string(i) + " is \"" + bundle.filament_presets[i] + "\"";
        out.error += ". Ask the user when it is not clear.";
        return out;
    }

    PresetCollection& presets = assistant_preset_collection(bundle, kind);
    const auto        usable  = [&kind](const Preset& p) { return p.is_visible && (kind == "printer" || p.is_compatible); };
    const Preset*     exact   = presets.find_preset(wanted, false, true);
    if (exact && usable(*exact)) {
        out.name = exact->name;
        return out;
    }

    // The name as the app shows it, without "@BBL X1C", when it means one preset only.
    std::vector<const Preset*> same;
    for (const Preset& p : presets)
        if (usable(p) && !p.is_default && (boost::iequals(p.name, wanted) || boost::iequals(p.alias, wanted)))
            same.push_back(&p);
    if (same.size() == 1) {
        out.name = same.front()->name;
        return out;
    }

    // The names that share the most words with the wanted one.
    std::vector<std::string> words;
    const std::string        text = boost::algorithm::to_lower_copy(wanted);
    boost::split(words, text, [](unsigned char c) { return c < 0x80 && !std::isalnum(c) && c != '.'; }, boost::token_compress_on);
    std::vector<std::pair<int, std::string>> close;
    for (const Preset& p : presets) {
        if (!usable(p) || p.is_default)
            continue;
        const std::string name = boost::algorithm::to_lower_copy(p.name);
        close.emplace_back(static_cast<int>(std::count_if(words.begin(), words.end(), [&name](const std::string& w) {
                               return !w.empty() && name.find(w) != std::string::npos;
                           })), p.name);
    }
    std::stable_sort(close.begin(), close.end(), [](const auto& a, const auto& b) { return a.first > b.first; });

    out.error = exact ? "select_preset: the " + kind + " preset \"" + wanted + "\" is hidden or does not fit the printer in use."
                      : "select_preset: there is no saved " + kind + " preset \"" + wanted + "\".";
    constexpr size_t kNames = 10;
    for (size_t i = 0; i < close.size() && i < kNames; ++i)
        out.error += (i ? ", \"" : " Names to use instead: \"") + close[i].second + "\"";
    if (!close.empty())
        out.error += ". Pick one only when it is what the user meant; else ask.";
    return out;
}

}} // namespace

#endif
