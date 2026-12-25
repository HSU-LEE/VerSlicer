#ifndef slic3r_AssistantAgentController_hpp_
#define slic3r_AssistantAgentController_hpp_

#include "AssistantAgentEventBus.hpp"
#include "AssistContextBuilder.hpp"
#include "AssistantClient.hpp"
#include "AssistantExecutionPolicy.hpp"

#include <atomic>
#include <cstdint>
#include <functional>
#include <memory>
#include <string>
#include <vector>

#include <nlohmann/json.hpp>

class wxString;
class wxWindow;

namespace Slic3r { namespace GUI {

struct AssistantWorkflowRun;
struct AssistantPipelineOptions;

struct AssistantAgentRunResult
{
    bool                             completed{false};
    bool                             cancelled{false};
    bool                             blocked{false};
    /** final_message is a raw connection error for format_chat_error(). */
    bool                             error{false};
    /** A set_config changed something the user can undo. */
    bool                             settings_changed{false};
    std::string                      final_message;
    std::vector<nlohmann::json>      step_tool_results;
    int                              steps_taken{0};
};

struct AssistantAgentCallbacks
{
    std::function<void(const wxString&)>              on_thinking;
    std::function<void(const AssistantAgentRunResult&)>   on_finished;
};

/** Multi-step observe → plan → act loop (Cursor-like agent). */
class AssistantAgentController
{
public:
    static constexpr int kDefaultMaxSteps = 40;

    AssistantAgentController(AssistantClient& client, std::string model);
    ~AssistantAgentController();

    /** Start a run; a running one ends first. conversation: earlier user/assistant turns, plain text. */
    void run_goal(const std::string& user_goal, const std::vector<AssistantMessage>& conversation,
                  AssistantExecutionPolicy policy, wxWindow* parent,
                  AssistantAgentCallbacks callbacks, int max_steps = kDefaultMaxSteps);

    /** End the run now, without on_finished. A new one can start at once. */
    void cancel();

    void set_model(std::string model);

    bool is_running() const { return m_running; }

    /** Called when slice completes while the agent is waiting. */
    void handle_agent_event(const AssistantAgentEvent& evt);

private:
    class SliceWatch;
    static constexpr int kMaxReadonlySteps = 5;

    void begin_step();
    void request_reply();
    /** Run one part of the turn; an exception ends the run with a message. */
    void guarded(const std::function<void()>& step);
    void end_run();
    AssistantAgentRunResult result_so_far() const;
    std::string verified_message(const std::string& assistant_msg) const;
    /** Merge the goal into the print-intent session and refresh the deterministic proposal. */
    void refresh_print_intent_and_proposal(bool korean);
    void on_llm_response(const std::string& text, const std::string& error);
    void dispatch_llm_actions(const std::string& text);
    void run_actions(const nlohmann::json& root, const std::string& assistant_msg, const std::string& fingerprint);
    void fail_turn_after_exception();
    void finish(AssistantAgentRunResult result);
    void handle_post_apply_verification(const nlohmann::json& root, const std::string& assistant_msg,
                                        const AssistantWorkflowRun& workflow);
    /** True when the last step started a slice that is still running. */
    bool wait_for_slice(const nlohmann::json& root);
    void note_slice_finished();
    void continue_after_slice(bool slice_ok);
    void proceed_after_tool_execution(const nlohmann::json& executed_root, const std::string& assistant_msg);
    AssistantPipelineOptions pipeline_options() const;

    AssistantClient&                  m_client;
    std::string                    m_model;
    std::shared_ptr<std::atomic<bool>> m_alive;
    // Changes when a run starts or ends. Callbacks carry the id they were made for.
    uint64_t                       m_run_id{0};
    bool                           m_running{false};
    int                            m_step{0};
    int                            m_max_steps{kDefaultMaxSteps};
    AssistantExecutionPolicy          m_policy{AssistantExecutionPolicy::AutoSafe};
    wxWindow*                      m_parent{nullptr};
    AssistantAgentCallbacks           m_callbacks;
    std::string                    m_user_goal;
    std::vector<AssistantMessage>     m_messages;
    std::vector<nlohmann::json>    m_step_tool_results;
    AssistContextBuilder::PrefetchBundle m_prefetch;
    std::string                    m_notes; // why parts of the last reply were not run

    bool                           m_awaiting_slice{false};
    bool                           m_slice_all_plates{false};
    int                            m_slice_idle_polls{0};
    std::unique_ptr<SliceWatch>    m_slice_watch;
    std::string                    m_pending_assistant_msg;
    nlohmann::json                 m_pending_executed_root;

    bool                           m_mutations_applied{false};
    bool                           m_asked_once{false};
    int                            m_refused_replies{0};
    int                            m_empty_replies{0};
    int                            m_readonly_steps{0};
    bool                           m_readonly_stall_nudged{false};
    std::string                    m_applied_fingerprint;
    std::string                    m_last_actions;
};

}} // namespace

#endif
