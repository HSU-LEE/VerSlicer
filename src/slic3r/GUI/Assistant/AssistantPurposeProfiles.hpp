#ifndef slic3r_AssistantPurposeProfiles_hpp_
#define slic3r_AssistantPurposeProfiles_hpp_

#include <nlohmann/json.hpp>

#include <optional>
#include <string>
#include <vector>

namespace Slic3r { namespace GUI {

/** What the print is for, in the user's terms ("a toy", "a bracket", "a vase").
 *  Each purpose maps to a fixed, reviewed set of print settings, so the result
 *  is predictable instead of improvised by the model. */
struct PurposeProfile
{
    std::string    id;          // "decorative", "functional", ...
    std::string    title;       // English; translated through the catalog
    std::string    why;         // one line for the review dialog and chat
    nlohmann::json options;     // print preset key -> value
};

class AssistantPurposeProfiles
{
public:
    static const std::vector<PurposeProfile>& all();
    static std::optional<PurposeProfile>       find(const std::string& id);

    /** {"type":"set_config","preset":"print","options":{...},"purpose":id,"reason":why} */
    static std::optional<nlohmann::json> to_set_config(const std::string& id);

    /** What the current printer's nozzle can print. 0 = not known. */
    struct NozzleLimits
    {
        double diameter{0.0};
        double min_layer{0.0};
        double max_layer{0.0};
    };
    /** Keep a layer height within the printer's limits (75% of the nozzle when it names none). */
    static double fit_layer_height(double height, const NozzleLimits& nozzle);
    /** Scale a purpose's layer height from the 0.4 mm nozzle it was written for. Once per action. */
    static void fit_to_nozzle(nlohmann::json& action, const NozzleLimits& nozzle);

    /** Purpose ids for the tool schema enum. */
    static std::vector<std::string> ids();
};

}} // namespace Slic3r::GUI

#endif
