#ifndef slic3r_AssistantActionExecutor_hpp_
#define slic3r_AssistantActionExecutor_hpp_

#include <functional>
#include <string>
#include <vector>

#include <nlohmann/json.hpp>

namespace Slic3r { class DynamicPrintConfig; }

namespace Slic3r { namespace GUI {

struct AssistantActionResult
{
    bool        success{false};
    bool        effective_change{false};
    std::string message;
    int         action_index{-1}; // position in root["actions"]; slice runs last
};

/** One setting a set_config action would change, as the preset stores it. */
struct AssistantConfigChange
{
    std::string key;
    std::string old_value;
    std::string new_value;
    std::string preset; // "print", "filament" or "printer"
    std::string preset_name;
};

struct AssistantSetConfigDryRunResult
{
    bool        ok{false};
    int         attempted{0};
    int         changed{0};
    std::string errors;
};

class AssistantActionExecutor
{
public:
    /** @param apply_mode false = question-only chat (no slicer actions). */
    static std::string build_system_prompt(bool apply_mode = true);
    static std::string build_context_json();
    /** Small context for the first chat turn (avoids overloading the model). */
    static std::string build_compact_context_json();

    /** Trim context JSON structurally (drop low-priority catalog entries) before sending to the model. */
    static std::string fit_context_json_to_limit(std::string json, size_t max_chars);

    /** Extract JSON object from assistant text (fenced block or raw). */
    static nlohmann::json extract_action_json(const std::string& assistant_text);

    /** Normalize set_config options (aliases, enable_brim, etc.) before apply or preview. */
    static void normalize_set_config_options(nlohmann::json& options);

    /** Normalize a single config key (aliases). */
    static std::string normalize_config_key(const std::string& key);

    /** Validate set_config against a preset without mutating live state. */
    static AssistantSetConfigDryRunResult dry_run_set_config(const nlohmann::json& action);

    /** Apply all set_config actions in root onto a config snapshot (preview/simulate). */
    static void apply_set_config_actions_to_config(DynamicPrintConfig& cfg, const nlohmann::json& root);

    /** Clear cached LLM context after settings change. */
    static void invalidate_context_cache();

    /** Invalidate context cache and refresh intent signals; optionally clear coach dedup. */
    static void notify_plater_context_changed(bool clear_coach_dedup = false);

    /** Normalize LLM set_config options (keys/values); no rule-based injection. */
    static void augment_actions_from_user_text(nlohmann::json& root, const std::string& user_request);
    static void boost_actions_from_user_text(nlohmann::json& root, const std::string& user_request);

    /** What the set_config actions in root would change, each against the preset it writes to. */
    static std::vector<AssistantConfigChange> preview_config_changes(const nlohmann::json& root);

    /** Fetch the pages of the wiki_search actions in root on another thread, then call done on the
     *  UI thread with root and the pages in it. Returns false, without calling, when there are none. */
    static bool fetch_wiki_pages(const nlohmann::json& root, std::function<void(nlohmann::json)> done);

    /** Names of the models an action works on ("" when none). */
    static std::string describe_target(const nlohmann::json& action);

    /** Object numbers selected in the 3D view, as "0,2". */
    static std::string selected_object_ids();

    /** Make a running execute() stop before its next action (Stop pressed during a slow one). */
    static void abort_running_batch();

    /** Merge values/settings/params aliases into options on a set_config action. */
    static void coalesce_set_config_action_options(nlohmann::json& action);

    /** Options after brim/support expansion and alias normalization (same as apply). */
    static nlohmann::json normalized_set_config_options_from_action(const nlohmann::json& action);

    /** Compare live config to normalized set_config expectations; returns mismatch lines. */
    static std::vector<std::string> verify_set_config_applied(const nlohmann::json& action,
                                                              const DynamicPrintConfig* live_cfg = nullptr);

    /** Live values for keys touched by set_config actions in root; a few common ones when there are none. */
    static nlohmann::json config_digest_for_set_config_actions(const nlohmann::json& root,
                                                               const std::string& user_goal_hint = {});

    static std::vector<AssistantActionResult> execute(const nlohmann::json& root);
};

}} // namespace

#endif
