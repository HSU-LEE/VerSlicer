#ifndef slic3r_AssistantActionPipelineCore_hpp_
#define slic3r_AssistantActionPipelineCore_hpp_

#include <functional>
#include <string>
#include <vector>

#include <nlohmann/json.hpp>

namespace Slic3r { namespace GUI {

/** Pure JSON pipeline helpers (no GUI / validator deps) for headless tests. */
class AssistantActionPipelineCore
{
public:
    static std::string action_fingerprint(const nlohmann::json& action);
    /** Drop repeated actions; the same action after selecting another model is kept. */
    static void        dedupe_actions_in_turn(nlohmann::json& root);

    /** What a step changes, including the model it worked on. Empty when it only reads.
     *  selection: object numbers selected before the step, as "0,2". */
    static std::string step_fingerprint(const nlohmann::json& root, const std::string& selection,
                                        const std::function<bool(const std::string&)>& is_observation);

    /** Object numbers an action names; -1 for one that is not a number. */
    static std::vector<int> object_refs(const nlohmann::json& action);
    /** Where those objects are now. Deleting or splitting shifts the numbers inside a batch.
     *  -1 when an object is gone or never existed. */
    static std::vector<int> current_indexes(const std::vector<int>& refs, const std::vector<size_t>& ids_before,
                                            const std::vector<size_t>& ids_now);
};

}} // namespace

#endif
