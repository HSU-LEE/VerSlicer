#ifndef slic3r_AssistantChatPanel_hpp_
#define slic3r_AssistantChatPanel_hpp_

#include "../GUI_Utils.hpp"
#include "../MakerWorld/MakerWorldImportFlow.hpp"
#include "../AIPipeline/PrintJobState.hpp"
#include "ChatGptAccount.hpp"
#include "ChatGptAccountBar.hpp"
#include "AssistantClient.hpp"
#include "AssistantAgentController.hpp"
#include "AssistantExecutionPolicy.hpp"

#include <nlohmann/json.hpp>

#include <atomic>
#include <chrono>
#include <cstdint>
#include <memory>
#include <string>
#include <vector>

class Button;
class ComboBox;
class ProgressBar;
class TextInput;
class wxBoxSizer;
class wxButton;
class wxPanel;
class wxStaticText;
class wxTextCtrl;
class wxTimer;

namespace Slic3r { namespace GUI {

class AssistantChatMessageList;
enum class ChatMessageRole;
enum class ChatMessageKind;

namespace AIPipeline {
class PrintJobOrchestrator;
struct PrintJobUiCallbacks;
}

class AssistantChatPanel : public wxPanel
{
public:
    explicit AssistantChatPanel(wxWindow* parent, bool show_header = true);
    ~AssistantChatPanel() override;

    void refresh_models(); // keeps Assistant warm / triggers auto-pull if needed
    void submit_text_and_send(const wxString& text);
    /** The next submit_text_and_send() is a question: answer it whatever mode is selected. */
    static void next_submit_only_explains();
    void set_input_text(const wxString& text);
    void focus_input();

    void set_collapsed(bool collapsed);
    bool is_collapsed() const { return m_collapsed; }

    /** Most recently created chat panel (nullptr when none is alive). Lets the
     *  agent loop route makerworld_find_and_print through the panel-owned
     *  orchestrator (with real chat/busy callbacks) instead of a detached one. */
    static AssistantChatPanel* active_panel();

    /** Add an assistant message that arrives after the reply (e.g. a printer
     *  confirming a change). Main thread only. */
    void post_assistant_note(const wxString& text, bool is_error = false);

    /** Start an end-to-end find-and-print job on the panel-owned orchestrator
     *  with this panel's UI callbacks. Returns false when the orchestrator flag
     *  is off, a job is already active, or start fails. Main thread only. */
    bool start_orchestrator_find_and_print(const std::string& query);

private:
    void load_settings();
    void save_settings();
    void ensure_assistant_ready();
    void ensure_default_model_ready(const std::vector<std::string>& models);
    void append_chat(const wxString& role, const wxString& text);
    void append_chat_message(ChatMessageRole role, const wxString& text,
                             ChatMessageKind kind /* = Normal; see .cpp */);
    void begin_thinking_block();
    void append_thinking_line(const wxString& line);
    void append_thinking_text(const wxString& text);
    void clear_thinking_block();
    void commit_thinking_block();
    wxString thinking_role_label() const;
    void set_busy(bool busy);
    void on_send(wxCommandEvent& event);
    // on_send routing helpers (Extract-Method decomposition; behavior-preserving).
    // Each route_* returns true when it fully handled the turn (on_send then returns).
    bool current_plate_has_model() const;
    bool route_orchestrator_reply(const std::string& user_utf8);
    std::string build_send_user_message(const wxString& user_text, const std::string& user_utf8);
    bool route_model_link(const wxString& user_text);
    // For m_change_request: say that Explain changed nothing, with a button that switches to Change and sends it again.
    void offer_change(const wxString& why = {});
    bool route_assist_loop(const std::string& user_utf8, bool plate_has_model);
    void dispatch_single_shot_chat(const std::string& user_msg, const std::string& user_utf8);
    void on_models_loaded(const std::vector<std::string>& models, const std::string& error);
    void start_assist_loop_turn(const std::string& user_utf8);
    void on_assist_loop_finished(const AssistantAgentRunResult& result);
    void on_chat_response(const std::string& assistant_text, const std::string& error);
    void on_chat_response_impl(const std::string& assistant_text, const std::string& error);
    void schedule_model_poll(int delay_ms);
    void trim_message_history();
    void reset_conversation();
    void set_assistant_mode(bool apply_mode);
    void update_system_welcome_in_chat();
    // Model list and status line only once an account is connected.
    void refresh_connected_ui();
    // Three things to try, shown until the first message.
    void show_examples();
    void undo_last_change();
    // Plain turns the agent gets as context ("yes, do it").
    void remember_turn(const char* role, const std::string& text);
    void refresh_mode_ui();
    void update_send_button_chrome();
    void cancel_inflight();
    void toggle_voice();
    void refresh_voice_button();
    // Re-apply the (possibly elided) input placeholder for the current width.
    void update_input_hint();
    wxString system_welcome_message() const;
    // show_unlinked: worth showing even before an account is connected (voice input).
    void set_status_text(const wxString& text, bool show_unlinked = false);
    MakerWorldFlowUiCallbacks makerworld_flow_callbacks();
    // Orchestrator-facing callbacks: progress bubbles + step channel + stop UI.
    AIPipeline::PrintJobUiCallbacks orchestrator_ui_callbacks();
    void on_pipeline_step(AIPipeline::PrintJobState state, const wxString& detail);
    void hide_pipeline_progress();
    // Token streaming into the pending bubble (single-chat path).
    AssistantClient::StreamCallback make_stream_callback(uint64_t gen);
    void on_stream_chunk(const std::string& chunk);
    // Phase 3: when the orchestrator flag is on and the LLM proposes a full
    // "find and print" intent, start the end-to-end job instead of the legacy
    // single-shot MakerWorld flow. Consumed find_and_print actions are removed
    // from `root`. Returns true when a job was started.
    bool maybe_start_orchestrator_job(nlohmann::json& root, const std::string& user_req);
    void retry_last_chat_simple();
    void update_model_label_ui();
    std::string resolve_installed_model(const std::vector<std::string>& models, const std::string& want) const;

    wxPanel*      m_header{nullptr};
    wxPanel*      m_status_host{nullptr};
    wxButton*     m_collapse_btn{nullptr};
    wxStaticText* m_title{nullptr};
    bool          m_show_header{true};

    wxPanel*      m_body{nullptr};
    AssistantChatMessageList* m_history_list{nullptr};
    TextInput*    m_input_field{nullptr};
    wxTextCtrl*   m_input_ctrl{nullptr};
    Button*       m_send_btn{nullptr};
    Button*       m_voice_btn{nullptr};
    Button*       m_reset_btn{nullptr};
    std::unique_ptr<ChatGptAccountBar> m_account_bar;
    Button*       m_explain_btn{nullptr};
    Button*       m_change_btn{nullptr};
    ComboBox*     m_model_combo{nullptr};
    wxStaticText* m_status{nullptr};
    bool          m_apply_mode{true};         // the user's choice, saved
    bool          m_turn_apply{true};         // what the current message is handled as
    bool          m_only_explain_once{false}; // set while a question is submitted for the user
    wxString      m_change_request;           // asked for while Explain is selected; offered after the answer

    // B3: compact pipeline progress strip (visible only during an active job).
    wxPanel*      m_pipeline_panel{nullptr};
    wxStaticText* m_pipeline_step_label{nullptr};
    ProgressBar*  m_pipeline_gauge{nullptr};
    Button*       m_pipeline_stop_btn{nullptr};

    // Streaming state for the in-flight request (guarded by m_request_gen).
    std::string   m_stream_buf;
    wxString      m_last_thinking_line;

    // Full placeholder text for the input field (elided to fit on narrow widths).
    wxString      m_input_hint_full;

    std::unique_ptr<AssistantAgentController>            m_assist_controller;
    std::unique_ptr<AIPipeline::PrintJobOrchestrator> m_orchestrator;

    AssistantClient               m_client;
    std::string                m_model;
    std::vector<std::string>   m_available_models;
    std::vector<AssistantMessage> m_messages;
    std::vector<AssistantMessage> m_conversation; // what was typed and shown, without context
    std::shared_ptr<std::atomic<bool>> m_alive;
    uint64_t                   m_request_gen{0};
    wxTimer*                   m_poll_timer{nullptr};
    bool                       m_pull_in_progress{false};
    int                        m_model_poll_failures{0};
    bool                       m_busy{false};
    bool                       m_collapsed{false};
    int                        m_empty_reply_retries{0};
};

}} // namespace

#endif
