#ifndef slic3r_AssistantActionJsonExtract_hpp_
#define slic3r_AssistantActionJsonExtract_hpp_

#include <nlohmann/json.hpp>

#include <string>

namespace Slic3r { namespace GUI {

/** Parse the JSON reply: the first object with actions, else the first with message/done (no GUI deps). */
nlohmann::json extract_assistant_action_json(const std::string& assistant_text);

/** Best-effort repair of truncated/malformed JSON object text. */
std::string repair_assistant_json_text(std::string text);

/** Extract with sanitize + repair + plain-text salvage before throwing. */
nlohmann::json extract_assistant_action_json_with_repair(const std::string& assistant_text);

/** Build {message, actions, recovered} from plain-text setting lines when JSON is missing or broken.
 *  Only lines that are nothing but "key: value" count. */
nlohmann::json try_salvage_assistant_action_json(const std::string& assistant_text);

/** done:true (or its text form), or status "complete". */
bool assistant_reply_is_done(const nlohmann::json& root);

enum class AssistantReplyKind
{
    Actions,     // run them
    FinalAnswer, // show the message and end the run
    AskOnce,     // prose before any tool ran: ask once whether a tool is needed
};

/** What the agent loop does with a reply. */
AssistantReplyKind assistant_classify_reply(const nlohmann::json& root, bool has_actions, bool tools_ran, bool nudged);

}} // namespace

#endif
