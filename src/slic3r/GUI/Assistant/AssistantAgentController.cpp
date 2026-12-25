#include "AssistantAgentController.hpp"
#include "AiLocale.hpp"
#include "AiCatalog.hpp"

#include "../UiDispatch.hpp"
#include "AssistantActionExecutor.hpp"
#include "AssistantActionJsonExtract.hpp"
#include "AssistantActionPipeline.hpp"
#include "AssistantActionPipelineCore.hpp"
#include "AssistantActionWorkflow.hpp"
#include "AssistantJsonUtil.hpp"
#include "AssistantAgentStateService.hpp"
#include "AssistantAgentEventBus.hpp"
#include "AssistContextBuilder.hpp"
#include "AssistantConfig.hpp"
#include "AssistantExecutionPolicy.hpp"
#include "AssistantToolRegistry.hpp"
#include "AssistantToolGateway.hpp"
#include "AssistantToolResult.hpp"
#include "AssistantConfigProposalBuilder.hpp"

#include "../AICoach/AIGuiOrchestrator.hpp"
#include "../BambuSmartPrint/PrintPlannerGui.hpp"
#include "../GUI_App.hpp"
#include "../I18N.hpp"
#include "../PartPlate.hpp"
#include "../Plater.hpp"

#include "libslic3r/BambuSmartPrint/PrintIntentSession.hpp"

#include <boost/log/trivial.hpp>

#include <wx/timer.h>

#include <algorithm>
#include <atomic>

namespace Slic3r { namespace GUI {

namespace {

void emit_thinking_lines(const AssistantAgentCallbacks& callbacks, const std::string& block)
{
    if (!callbacks.on_thinking || block.empty())
        return;
    size_t start = 0;
    while (start < block.size()) {
        size_t end = block.find('\n', start);
        if (end == std::string::npos)
            end = block.size();
        const std::string line = block.substr(start, end - start);
        if (!line.empty())
            callbacks.on_thinking(wxString::FromUTF8(line));
        start = end + 1;
    }
}

std::string build_assist_loop_system_prompt(bool korean)
{
    std::string prompt = AssistantActionExecutor::build_system_prompt(true);
    prompt += "\n\n## Loop\n"
              "- Batch only actions that do not depend on each other's results.\n"
              "- Do not set done:true before you have seen tool results. Set it as soon as every part of the request is done.\n"
              "- After a change lands, go on with the parts that are still open. Do not look up settings the user did not ask about.\n"
              "- If the same call returns the same result again, say why and stop.\n";
    prompt += AssistantToolRegistry::agent_tools_schema_block(korean);
    return prompt;
}

void trim_assist_messages(std::vector<AssistantMessage>& messages)
{
    constexpr size_t kKeepTail = 60;
    if (messages.size() <= 1 + kKeepTail)
        return;
    std::vector<AssistantMessage> trimmed;
    trimmed.reserve(1 + kKeepTail);
    trimmed.push_back(messages.front());
    trimmed.insert(trimmed.end(), messages.end() - static_cast<ptrdiff_t>(kKeepTail), messages.end());
    messages.swap(trimmed);
}

void reorder_actions_readonly_first(nlohmann::json& root)
{
    if (!root.contains("actions") || !root["actions"].is_array())
        return;
    nlohmann::json readonly = nlohmann::json::array();
    nlohmann::json mutating = nlohmann::json::array();
    for (const auto& a : root["actions"]) {
        if (!a.is_object()) {
            mutating.push_back(a);
            continue;
        }
        const std::string type = AssistantJson::str(a, "type");
        if (assistant_action_is_readonly(type))
            readonly.push_back(a);
        else
            mutating.push_back(a);
    }
    root["actions"] = nlohmann::json::array();
    for (const auto& a : readonly)
        root["actions"].push_back(a);
    for (const auto& a : mutating)
        root["actions"].push_back(a);
}

AssistantAgentController* g_active_agent = nullptr;
bool                   g_agent_event_hook_installed = false;

bool tool_step_is_readonly(const nlohmann::json& step)
{
    if (!step.is_array() || step.empty())
        return false;
    for (const auto& r : step) {
        if (!r.is_object())
            return false;
        const std::string tool = r.value("tool", "");
        if (!AssistantToolRegistry::is_observation(tool))
            return false;
    }
    return true;
}

bool step_has_failure(const nlohmann::json& step)
{
    return step.is_array() && std::any_of(step.begin(), step.end(), [](const nlohmann::json& r) {
        return r.is_object() && !r.value("ok", true);
    });
}

bool is_empty_reply_error(const std::string& error)
{
    return error == "Empty assistant response" || error.find("Empty Ollama reply") != std::string::npos
        || error.find("Empty HTTP body") != std::string::npos;
}

bool current_plate_sliced()
{
    Plater*    plater = wxGetApp().plater();
    PartPlate* plate  = plater ? plater->get_partplate_list().get_curr_plate() : nullptr;
    return plate && plate->is_slice_result_valid();
}

bool plater_is_slicing()
{
    Plater* plater = wxGetApp().plater();
    return plater && plater->is_background_process_slicing();
}

void on_global_agent_event(const AssistantAgentEvent& evt)
{
    if (evt.kind != AssistantAgentEventKind::SliceDone)
        return;
    AssistantAgentController* agent = g_active_agent;
    if (!agent || !agent->is_running())
        return;
    const bool success = evt.payload.value("success", false);
    post_to_ui([agent, success]() {
        if (!wxGetApp().initialized() || wxGetApp().is_closing())
            return;
        if (!g_active_agent || g_active_agent != agent || !agent->is_running())
            return;
        agent->handle_agent_event({AssistantAgentEventKind::SliceDone, {{"success", success}}});
    });
}

void ensure_agent_event_hook()
{
    if (g_agent_event_hook_installed)
        return;
    g_agent_event_hook_installed = true;
    AssistantAgentEventBus::instance().subscribe(on_global_agent_event);
}

} // namespace

// Slicing can end without an event (validation error, another plate, a changed
// setting). Look at the slicer itself every second while the agent waits.
class AssistantAgentController::SliceWatch : public wxTimer
{
public:
    explicit SliceWatch(std::function<void()> poll) : m_poll(std::move(poll)) {}
    void Notify() override { m_poll(); }

private:
    std::function<void()> m_poll;
};

AssistantAgentController::AssistantAgentController(AssistantClient& client, std::string model)
    : m_client(client), m_model(std::move(model)), m_alive(std::make_shared<std::atomic<bool>>(true))
{
}

AssistantAgentController::~AssistantAgentController()
{
    // Invalidate the liveness token BEFORE the object is gone. All async
    // continuations (client callbacks, scheduled verifications, the global
    // SliceDone hook) run on the main thread via CallAfter and check
    // m_alive / g_active_agent first; this destructor also runs on the main
    // thread, so flipping the token here makes any captured raw `this`
    // unreachable after the check.
    m_alive->store(false);
    m_callbacks = {};
    cancel();
    AssistantClient::cancel_active_requests(AssistantCancelDomain::Chat);
}

void AssistantAgentController::set_model(std::string model)
{
    m_model = std::move(model);
}

void AssistantAgentController::cancel()
{
    // The run ends here. Whatever is still on its way (a reply, a slice, a posted
    // check) belongs to an older run id and is ignored when it arrives.
    const bool was_running = m_running;
    end_run();
    m_callbacks = {};
    if (was_running) {
        AssistantActionExecutor::abort_running_batch();
        AssistantClient::cancel_active_requests(AssistantCancelDomain::Chat);
    }
}

void AssistantAgentController::end_run()
{
    ++m_run_id;
    m_running        = false;
    m_awaiting_slice = false;
    m_slice_watch.reset();
    if (g_active_agent == this)
        g_active_agent = nullptr;
}

void AssistantAgentController::run_goal(const std::string& user_goal, const std::vector<AssistantMessage>& conversation,
                                     AssistantExecutionPolicy policy, wxWindow* parent,
                                     AssistantAgentCallbacks callbacks, int max_steps)
{
    if (m_running)
        cancel();
    ensure_agent_event_hook();
    ++m_run_id;
    m_running        = true;
    m_awaiting_slice = false;
    m_step           = 0;
    m_max_steps      = max_steps > 0 ? max_steps : assistant_assist_max_steps();
    m_policy         = policy;
    m_parent         = parent;
    m_callbacks      = std::move(callbacks);
    m_user_goal      = user_goal;
    m_step_tool_results.clear();
    m_messages.clear();
    m_notes.clear();
    m_mutations_applied     = false;
    m_asked_once            = false;
    m_refused_replies       = 0;
    m_empty_replies         = 0;
    m_readonly_steps        = 0;
    m_readonly_stall_nudged = false;
    m_applied_fingerprint.clear();
    m_last_actions.clear();

    guarded([&]() {
        const bool ko = wxGetApp().current_language_code().StartsWith("ko");
        m_prefetch = AssistContextBuilder::prefetch_for_goal(user_goal, ko);
        m_messages.push_back({"system", build_assist_loop_system_prompt(ko)});
        // "Yes, do it" and "a bit more" only make sense with what was said before.
        m_messages.insert(m_messages.end(), conversation.begin(), conversation.end());
        m_messages.push_back(
            {"user", AssistContextBuilder::build_initial_user_block(user_goal, nlohmann::json::object(), m_prefetch, ko)});
        begin_step();
    });
}

void AssistantAgentController::guarded(const std::function<void()>& step)
{
    // Replies are handled on the wx main thread. An uncaught throw (JSON type errors,
    // mesh/plater edge cases in a tool) would unwind the wx main loop and terminate the
    // app, or leave the run without an end. End the turn with a message instead.
    const auto alive = m_alive;
    try {
        step();
        return;
    } catch (const std::exception& ex) {
        BOOST_LOG_TRIVIAL(error) << "Assistant agent step failed: " << ex.what();
    } catch (...) {
        BOOST_LOG_TRIVIAL(error) << "Assistant agent step failed: unknown error";
    }
    AIGuiOrchestrator::instance().on_chat_apply_end(false);
    if (alive->load())
        fail_turn_after_exception();
}

void AssistantAgentController::refresh_print_intent_and_proposal(bool korean)
{
    // Best-effort deterministic proposal. Never let an exception escape here: this runs on
    // the main thread inside the agent loop, and an uncaught throw would unwind the wx main
    // loop (OnExceptionInMainLoop rethrows) and quit the whole app.
    try {
        auto& session = BambuSmartPrint::PrintIntentSession::instance();
        if (Plater* plater = wxGetApp().plater()) {
            const BambuSmartPrint::PlateContext ctx = PrintPlannerGui::build_plate_context(plater);
            session.merge_turn(m_user_goal, ctx.mesh, ctx.base_config);
            AssistantConfigProposalBuilder::build_from_context(plater, ctx, session.intent(), korean);
        } else {
            session.merge_turn(m_user_goal);
        }
    } catch (const std::exception& ex) {
        BOOST_LOG_TRIVIAL(error) << "Ollama agent proposal build failed: " << ex.what();
    } catch (...) {
        BOOST_LOG_TRIVIAL(error) << "Ollama agent proposal build failed: unknown error";
    }
}

AssistantAgentRunResult AssistantAgentController::result_so_far() const
{
    AssistantAgentRunResult r;
    r.steps_taken       = m_step;
    r.step_tool_results = m_step_tool_results;
    for (const auto& step : m_step_tool_results)
        for (const auto& row : step)
            if (row.is_object() && AssistantJson::str(row, "tool") == "set_config" && AssistantJson::flag(row, "changed"))
                r.settings_changed = true;
    return r;
}

void AssistantAgentController::begin_step()
{
    if (!m_running || !m_alive->load())
        return;
    if (m_step >= m_max_steps) {
        AssistantAgentRunResult r = result_so_far();
        r.blocked                 = true;
        r.final_message           = ai_catalog_text("Reached maximum agent steps.");
        finish(std::move(r));
        return;
    }

    ++m_step;
    if (m_step == 1 && m_callbacks.on_thinking)
        m_callbacks.on_thinking(AiLocale::text("Thinking about how to do this."));

    trim_assist_messages(m_messages);
    request_reply();
}

void AssistantAgentController::request_reply()
{
    const auto     alive = m_alive;
    const uint64_t run   = m_run_id;
    m_client.chat(m_model, m_messages,
                  [this, alive, run](const std::string& text, const std::string& error) {
                      post_to_ui([this, alive, run, text, error]() {
                          if (!alive->load() || wxGetApp().is_closing() || run != m_run_id)
                              return;
                          guarded([&]() { on_llm_response(text, error); });
                      });
                  },
                  AssistantRequestKind::Chat, nullptr, AssistantToolGateway::assistant_tools().dump());
}

AssistantPipelineOptions AssistantAgentController::pipeline_options() const
{
    AssistantPipelineOptions opt;
    opt.apply_mode                = true;
    opt.include_makerworld        = true;
    opt.user_request              = m_user_goal;
    opt.mutations_already_applied = m_mutations_applied;
    return opt;
}

void AssistantAgentController::on_llm_response(const std::string& text, const std::string& given_error)
{
    std::string error = given_error;
    if (error.empty() && text.find_first_not_of(" \t\r\n") == std::string::npos)
        error = "Empty assistant response";
    if (error.empty()) {
        dispatch_llm_actions(text);
        return;
    }
    if (is_empty_reply_error(error) && m_empty_replies < 2) {
        ++m_empty_replies;
        request_reply();
        return;
    }
    AssistantAgentRunResult r = result_so_far();
    r.blocked                 = true;
    r.error                   = true;
    r.final_message           = error;
    finish(std::move(r));
}

void AssistantAgentController::fail_turn_after_exception()
{
    if (!m_running)
        return;
    AssistantAgentRunResult r = result_so_far();
    r.blocked                 = true;
    r.final_message           = ai_catalog_text("Something went wrong while processing that. Please try again.");
    finish(std::move(r));
}

void AssistantAgentController::dispatch_llm_actions(const std::string& text)
{
    m_messages.push_back({"assistant", text});

    nlohmann::json root;
    try {
        root = AssistantActionExecutor::extract_action_json(text);
    } catch (...) {
        root = nlohmann::json::object({{"message", text}});
    }

    std::string       assistant_msg = AssistantJson::str(root, "message");
    const std::string call_error    = AssistantToolGateway::take_error(assistant_msg);
    root["message"] = assistant_msg;

    reorder_actions_readonly_first(root);
    const AssistantPipelineResult piped = AssistantActionPipeline::process_actions(root, pipeline_options());
    m_notes.clear();
    for (const std::string& w : piped.sanitized.warnings)
        m_notes += "- " + w + "\n";
    if (!call_error.empty())
        m_notes += "- " + call_error + "\n";

    const bool has_actions = AssistantActionWorkflow::has_executable_actions(root);
    if (!has_actions && !m_notes.empty() && !assistant_reply_is_done(root) && m_refused_replies < 3) {
        // Say why nothing ran, or the model only repeats itself.
        ++m_refused_replies;
        m_messages.push_back({"user", "Nothing was run:\n" + m_notes
                                      + "\nCorrect the call, or tell the user what is not possible and set done:true.\n\nRequest:\n" + m_user_goal});
        begin_step();
        return;
    }
    switch (assistant_classify_reply(root, has_actions, !m_step_tool_results.empty(), m_asked_once)) {
    case AssistantReplyKind::AskOnce:
        m_asked_once = true;
        m_messages.push_back({"user", "If the request needs a change or a look at the plate, call the tool now. If your answer is complete, "
                                      "send it again with done:true and no actions.\n\nRequest:\n" + m_user_goal});
        begin_step();
        return;
    case AssistantReplyKind::FinalAnswer: {
        AssistantAgentRunResult r = result_so_far();
        r.completed               = true;
        r.final_message           = assistant_msg;
        if (r.final_message.empty())
            r.final_message = verified_message({});
        finish(std::move(r));
        return;
    }
    case AssistantReplyKind::Actions: break;
    }

    // Which model is selected decides what "rotate 45" works on.
    const std::string fingerprint = AssistantActionPipelineCore::step_fingerprint(
        root, AssistantActionExecutor::selected_object_ids(), AssistantToolRegistry::is_observation);
    if (!fingerprint.empty() && fingerprint == m_applied_fingerprint) {
        AssistantAgentRunResult r = result_so_far();
        r.completed               = true;
        r.final_message           = ai_catalog_text("That change is already applied on the plate.");
        finish(std::move(r));
        return;
    }

    emit_thinking_lines(m_callbacks, assistant_thinking_planned_actions(root, wxGetApp().current_language_code().StartsWith("ko")));
    // Help pages take seconds to load. The window stays usable and Stop works meanwhile.
    const auto     alive = m_alive;
    const uint64_t run   = m_run_id;
    if (AssistantActionExecutor::fetch_wiki_pages(root, [this, alive, run, assistant_msg, fingerprint](nlohmann::json with_pages) {
            if (alive->load() && run == m_run_id && !wxGetApp().is_closing())
                guarded([&]() { run_actions(with_pages, assistant_msg, fingerprint); });
        }))
        return;
    run_actions(root, assistant_msg, fingerprint);
}

void AssistantAgentController::run_actions(const nlohmann::json& root, const std::string& assistant_msg, const std::string& fingerprint)
{
    // The review dialog and some tools let the app handle events, so Stop, a new
    // message or closing the panel can happen inside this call.
    const auto     alive = m_alive;
    const uint64_t run   = m_run_id;
    AIGuiOrchestrator::instance().on_chat_apply_begin();
    AssistantWorkflowRun workflow = AssistantActionWorkflow::execute_with_policy(root, m_parent, m_policy);
    const bool applied = std::any_of(workflow.results.begin(), workflow.results.end(), [](const AssistantActionResult& r) {
        return r.success && r.effective_change;
    });
    AIGuiOrchestrator::instance().on_chat_apply_end(applied, root, "ollama_assist_loop");
    if (!alive->load() || run != m_run_id)
        return;

    m_step_tool_results.push_back(assistant_tool_results_from_workflow(root, workflow));
    if (applied) {
        m_mutations_applied = true;
        if (!fingerprint.empty())
            m_applied_fingerprint = fingerprint;
    }

    // Checked after the events the change queued.
    post_to_ui([this, alive, run, root, assistant_msg, workflow = std::move(workflow)]() {
        if (!alive->load() || wxGetApp().is_closing() || run != m_run_id)
            return;
        guarded([&]() { handle_post_apply_verification(root, assistant_msg, workflow); });
    });
}

std::string AssistantAgentController::verified_message(const std::string& assistant_msg) const
{
    return assistant_verified_user_message(m_step_tool_results, assistant_msg, wxGetApp().current_language_code().StartsWith("ko"));
}

void AssistantAgentController::handle_post_apply_verification(const nlohmann::json& root, const std::string& assistant_msg,
                                                           const AssistantWorkflowRun& workflow)
{
    // The user said no. That is an answer, not a change that failed to stick.
    if (workflow.cancelled || workflow.preview_only) {
        AssistantAgentRunResult r = result_so_far();
        r.blocked                 = true;
        r.cancelled               = workflow.cancelled;
        if (m_mutations_applied)
            r.final_message = verified_message({}) + "\n" + ai_catalog_text("The last change was not applied.");
        else
            r.final_message = ai_catalog_text("Cancelled — nothing was changed.");
        finish(std::move(r));
        return;
    }

    const AssistantConfigVerifyReport report =
        AssistantAgentStateService::verify_set_config_actions(root, m_user_goal, workflow.results);
    if (!m_step_tool_results.empty() && report.tool_results.is_array() && !report.tool_results.empty())
        m_step_tool_results.back().insert(m_step_tool_results.back().end(), report.tool_results.begin(),
                                          report.tool_results.end());
    if (!report.all_ok) {
        const bool ko = wxGetApp().current_language_code().StartsWith("ko");
        m_messages.push_back({"user", AssistantAgentStateService::build_verify_retry_nudge(report, ko) + m_user_goal});
        begin_step();
        return;
    }

    emit_thinking_lines(m_callbacks, assistant_thinking_after_tools(m_step_tool_results.back(),
                                                                    wxGetApp().current_language_code().StartsWith("ko")));

    m_pending_assistant_msg = assistant_msg;
    m_pending_executed_root = root;
    if (wait_for_slice(root))
        return;
    proceed_after_tool_execution(root, assistant_msg);
}

bool AssistantAgentController::wait_for_slice(const nlohmann::json& root)
{
    // Only a slice this step started. An older one is over, even if a later change made its result invalid.
    const nlohmann::json& results = m_step_tool_results.back();
    const bool started = std::any_of(results.begin(), results.end(), [](const nlohmann::json& r) {
        return AssistantJson::str(r, "tool") == "slice" && AssistantJson::flag(r, "ok") && AssistantJson::flag(r, "changed");
    });
    if (!started || (current_plate_sliced() && !plater_is_slicing())) {
        if (started)
            note_slice_finished();
        return false;
    }

    m_slice_all_plates = std::any_of(root["actions"].begin(), root["actions"].end(), [](const nlohmann::json& a) {
        return AssistantJson::str(a, "type") == "slice" && AssistantJson::str(a, "scope") == "all";
    });
    m_awaiting_slice   = true;
    g_active_agent     = this;
    m_slice_idle_polls = 0;
    const auto alive = m_alive;
    m_slice_watch    = std::make_unique<SliceWatch>([this, alive]() {
        if (!alive->load() || !m_awaiting_slice || wxGetApp().is_closing())
            return;
        // Between two plates the slicer is idle for a moment.
        m_slice_idle_polls = plater_is_slicing() ? 0 : m_slice_idle_polls + 1;
        if (m_slice_idle_polls >= 3) {
            const uint64_t run = m_run_id;
            // Not from inside the timer: continuing destroys it.
            post_to_ui([this, alive, run]() {
                if (alive->load() && run == m_run_id && m_awaiting_slice)
                    guarded([&]() { continue_after_slice(current_plate_sliced()); });
            });
        }
    });
    m_slice_watch->Start(1000);
    return true;
}

void AssistantAgentController::note_slice_finished()
{
    for (auto& r : m_step_tool_results.back())
        if (AssistantJson::str(r, "tool") == "slice")
            r["message"] = "Slicing finished";
}

void AssistantAgentController::handle_agent_event(const AssistantAgentEvent& evt)
{
    if (evt.kind != AssistantAgentEventKind::SliceDone || !m_awaiting_slice)
        return;
    // A failure may belong to an older slice this one replaced, and with all plates one plate
    // done is not the end. In both cases the watch notices when the slicer stops.
    if (!AssistantJson::flag(evt.payload, "success") || m_slice_all_plates)
        return;
    guarded([&]() { continue_after_slice(true); });
}

void AssistantAgentController::continue_after_slice(bool slice_ok)
{
    if (!m_running)
        return;

    m_awaiting_slice = false;
    m_slice_watch.reset();
    if (g_active_agent == this)
        g_active_agent = nullptr;

    if (!slice_ok) {
        AssistantAgentRunResult r = result_so_far();
        r.blocked                 = true;
        r.final_message           = ai_catalog_text("Slicing failed.");
        finish(std::move(r));
        return;
    }

    note_slice_finished();
    proceed_after_tool_execution(m_pending_executed_root, m_pending_assistant_msg);
}

void AssistantAgentController::proceed_after_tool_execution(const nlohmann::json& executed_root, const std::string& assistant_msg)
{
    const nlohmann::json& tool_results = m_step_tool_results.back();
    const bool            readonly     = tool_step_is_readonly(tool_results);

    // done:true sent together with actions counts only when they worked and there is nothing
    // the model has not seen yet.
    if (assistant_reply_is_done(executed_root) && !readonly && !step_has_failure(tool_results) && m_notes.empty()) {
        AssistantAgentRunResult r = result_so_far();
        r.completed               = true;
        r.final_message           = verified_message(assistant_msg);
        if (r.final_message.empty())
            r.final_message = ai_catalog_text("The request is applied.");
        finish(std::move(r));
        return;
    }

    // Asking for the same thing with the same result again, or looking around without acting.
    const std::string actions = executed_root.contains("actions") ? executed_root["actions"].dump() : std::string();
    const bool        repeated = actions == m_last_actions && m_step_tool_results.size() >= 2
        && tool_results == m_step_tool_results[m_step_tool_results.size() - 2];
    m_last_actions   = actions;
    m_readonly_steps = readonly ? m_readonly_steps + 1 : 0;
    if (repeated || m_readonly_steps >= kMaxReadonlySteps) {
        if (readonly && !m_readonly_stall_nudged) {
            m_readonly_stall_nudged = true;
            m_readonly_steps        = 0;
            m_messages.push_back({"user", "Tool results (JSON):\n" + tool_results.dump(2)
                                          + "\n\nYou have read enough. Now make the change the user asked for, or answer with done:true "
                                            "and the reason you cannot.\n\nRequest:\n" + m_user_goal});
            begin_step();
            return;
        }
        AssistantAgentRunResult r = result_so_far();
        r.blocked                 = true;
        r.final_message           = m_mutations_applied
            ? verified_message({}) + "\n" + ai_catalog_text("Applied the changes that went through. Stopped because the same result repeated.")
            : ai_catalog_text("No setting was changed. Stopped after the same state was read again. Say the value you want more specifically.");
        finish(std::move(r));
        return;
    }

    std::string feedback = std::string("Tool results (JSON):\n") + tool_results.dump(2);
    for (const auto& r : tool_results)
        if (r.is_object() && !r.value("ok", true) && r.contains("blocker") && r["blocker"].is_string())
            feedback += std::string("\nBlocker: ") + r["blocker"].get<std::string>();
    if (!m_notes.empty())
        feedback += "\n\nNot run or adjusted:\n" + m_notes;
    if (!assistant_msg.empty())
        feedback += std::string("\n\nAssistant note:\n") + assistant_msg;
    feedback += std::string("\n\nIf every part of the request is done, return done:true with a short summary and stop. Do not keep tuning. "
                            "If a part is still open, do it now.\nRequest:\n") + m_user_goal;
    m_messages.push_back({"user", std::move(feedback)});

    begin_step();
}

void AssistantAgentController::finish(AssistantAgentRunResult result)
{
    const auto on_finished = std::move(m_callbacks.on_finished);
    end_run();
    m_callbacks = {};
    if (on_finished)
        on_finished(result);
}

}} // namespace
