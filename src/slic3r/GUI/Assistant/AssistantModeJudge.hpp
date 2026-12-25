#ifndef slic3r_AssistantModeJudge_hpp_
#define slic3r_AssistantModeJudge_hpp_

#include <optional>
#include <string>

namespace Slic3r { namespace GUI {

/** Reads from what the user wrote whether it needs Question or Apply mode.
 *  "리트랙션이 뭐야?" is only answered, also when Change is selected. Checks that
 *  need tools ("잘 뽑힐까?") stay in Apply. */
class AssistantModeJudge
{
public:
    /** The mode the text needs (true = Apply), or nullopt when apply_mode suits it. */
    static std::optional<bool> judge(const std::string& user_text, bool apply_mode);

    struct Turn
    {
        bool apply{false};        // carry out changes for this message
        bool offer_change{false}; // it asks for a change, but Explain is selected
    };
    /** How to handle one message. Explain is a promise that nothing changes, so the
     *  text can only turn Change into Explain, never the other way round. */
    static Turn turn_for(const std::string& user_text, bool apply_mode);
};

}} // namespace Slic3r::GUI

#endif
