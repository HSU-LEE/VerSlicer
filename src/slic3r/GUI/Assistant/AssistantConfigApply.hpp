#ifndef slic3r_AssistantConfigApply_hpp_
#define slic3r_AssistantConfigApply_hpp_

#include <nlohmann/json_fwd.hpp>

#include <string>
#include <vector>

namespace Slic3r { class DynamicPrintConfig; }

namespace Slic3r { namespace GUI {

/** The part of set_config that needs no window: reads what the model wrote,
 *  checks it, and writes it to one config. Shared by apply, preview and verify. */
class AssistantConfigApply
{
public:
    struct Result
    {
        bool                     ok{false};
        int                      attempted{0};
        int                      changed{0};
        std::string              errors;
        std::vector<std::string> applied_kvs; // "key=value", as stored
    };

    /** Key aliases the model or the user may write. */
    static std::string normalize_key(std::string key);

    /** Merge values/settings/params aliases into options. */
    static void coalesce_options(nlohmann::json& action);

    /** Canonical keys, then the options a request implies (brim type, support type). */
    static void normalize_options(nlohmann::json& options);

    /** Value as config text: units and number words removed, enum names matched.
     *  A list ("215,220") stays a list and is refused for a single-value setting. */
    static bool value_text(const std::string& key, const nlohmann::json& value, std::string& text, std::string& error);

    /** Write the action's options to cfg. A bad option is skipped and named in errors. */
    static Result apply(DynamicPrintConfig& cfg, const nlohmann::json& action, bool skip_unchanged);

    /** What is still different from the action's options in cfg. */
    static std::vector<std::string> mismatches(const DynamicPrintConfig& cfg, const nlohmann::json& action);
};

}} // namespace Slic3r::GUI

#endif
