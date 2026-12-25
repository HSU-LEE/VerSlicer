#include "AssistantModeJudge.hpp"
#include "AssistantChatPanel.hpp"
#include "AiCatalog.hpp"
#include "../UiDispatch.hpp"
#include "AiPrivacyConsent.hpp"
#include "AssistantActionExecutor.hpp"
#include "AssistantActionPipeline.hpp"
#include "AssistantIntentContext.hpp"
#include "AssistantJsonUtil.hpp"
#include "AssistantModelPick.hpp"
#include "AssistantActionWorkflow.hpp"
#include "AssistantAgentGoalPlanner.hpp"
#include "AssistantAgentStateService.hpp"
#include "AssistantConfig.hpp"
#include "AssistantExecutionPolicy.hpp"
#include "AssistantProcessingNotice.hpp"
#include "AssistantToolResult.hpp"
#include "AssistantTelemetry.hpp"
#include "AssistantUserFlow.hpp"
#include "AssistantVoiceInput.hpp"
#include "AssistRouter.hpp"
#include "../MakerWorld/MakerWorldImportFlow.hpp"
#include "../MakerWorld/MakerWorldTypes.hpp"
#include "../MakerWorld/MakerWorldUrl.hpp"

#include "../BambuSmartPrint/BambuSmartPrintUi.hpp"
#include "../BambuSmartPrint/PrintPlannerGui.hpp"
#include "../AIPipeline/PrintJob.hpp"
#include "../AIPipeline/PrintJobOrchestrator.hpp"
#include "../AIPipeline/PrintJobState.hpp"
#include "../AIPipeline/PrintJobUiAdapter.hpp"
#include "AiLocale.hpp"
#include "AssistantChatMessageList.hpp"
#include "AssistantConfigProposalBuilder.hpp"
#include "libslic3r/BambuSmartPrint/PrintGoalParser.hpp"
#include "libslic3r/BambuSmartPrint/PrintGoalSession.hpp"
#include "libslic3r/BambuSmartPrint/PrintIntentSession.hpp"
#include "libslic3r/BambuSmartPrint/PrintPlanner.hpp"
#include "../GUI_App.hpp"
#include "../I18N.hpp"
#include "../Plater.hpp"
#include "../Widgets/Button.hpp"
#include "../Widgets/ComboBox.hpp"
#include "../Widgets/ProgressBar.hpp"
#include "../Widgets/TextInput.hpp"

#include <wx/clipbrd.h>
#include <wx/msgdlg.h>
#include <wx/control.h>
#include <wx/menu.h>
#include <wx/dcclient.h>
#include <wx/sizer.h>
#include <wx/textctrl.h>
#include <wx/stattext.h>
#include <wx/timer.h>
#include <wx/utils.h>
#include <wx/filefn.h>
#include <wx/settings.h>
#include <wx/weakref.h>

#include <boost/algorithm/string.hpp>
#include <boost/log/trivial.hpp>

#include <algorithm>
#include <cmath>
#include <optional>
#include <thread>
#include <unordered_set>
#include <utility>

namespace Slic3r { namespace GUI {

namespace {

constexpr const char* kAssistantModeKey = "assistant_mode";
constexpr const char* kModeApply         = "apply";
constexpr const char* kModeAssist        = "assist";
constexpr const char* kModeQuestion      = "question";
constexpr int         kMaxModelPollFailures = 12;
constexpr size_t      kMaxContextChars      = 48000;

std::string last_user_request_text(const std::vector<AssistantMessage>& messages)
{
    for (auto it = messages.rbegin(); it != messages.rend(); ++it) {
        if (it->role != "user")
            continue;
        const std::string& s = it->content;
        const std::string marker = "\n\nUser request:\n";
        const auto pos = s.rfind(marker);
        if (pos != std::string::npos)
            return s.substr(pos + marker.size());
        return s;
    }
    return {};
}

static bool looks_like_json_parse_error(const std::string& what)
{
    return what.find("parse") != std::string::npos || what.find("JSON") != std::string::npos
        || what.find("json.exception") != std::string::npos
        || what.find("balanced JSON") != std::string::npos;
}

static wxString format_chat_error(const std::string& raw)
{
    const bool ko = AiLocale::korean();
    if (raw.find("privacy notice not accepted") != std::string::npos)
        return AiLocale::text("Agree to the AI assistant data notice first. Send your message again to see it.");
    if (raw.find("Connect a ChatGPT account") != std::string::npos)
        return AiLocale::text("Connect ChatGPT with the button above.");
    if (raw.find("plan use was not granted") != std::string::npos || raw.find("access_denied") != std::string::npos)
        return AiLocale::text("Allow ChatGPT plan use in the browser. A Plus or Pro account is required.");
    if (raw.find("sign-in timed out") != std::string::npos || raw.find("sign-in has expired") != std::string::npos
        || raw.find("invalid_grant") != std::string::npos || raw.find("refresh_token") != std::string::npos)
        return AiLocale::text("ChatGPT sign-in expired. Press Connect again.");
    if (raw.find("Could not store") != std::string::npos)
        return AiLocale::text("Could not save the ChatGPT sign-in on this Mac.");

    if (raw.find("HTTP 429") != std::string::npos || raw.find("rate limit") != std::string::npos
        || raw.find("usage limit") != std::string::npos)
        return AiLocale::text("You've hit your ChatGPT usage limit. Try again later or choose another model.");
    if (raw.find("HTTP 401") != std::string::npos || raw.find("HTTP 403") != std::string::npos
        || raw.find("does not match the saved sign-in") != std::string::npos
        || raw.find("account does not match") != std::string::npos)
        return AiLocale::text("Your ChatGPT connection is no longer valid. Sign out, then connect again.");
    if (raw.find("HTTP 5") != std::string::npos)
        return AiLocale::text("ChatGPT is having a temporary problem. Try again in a moment.");
    if (raw.find("no models for VerSlicer") != std::string::npos)
        return AiLocale::text("This ChatGPT plan has no models VerSlicer can use. A Plus or Pro plan is required.");
    if (raw == "Request cancelled")
        return AiLocale::text("Request cancelled.");
    if (raw.find("sign-in callback") != std::string::npos || raw.find("start ChatGPT sign-in") != std::string::npos)
        return AiLocale::text("Couldn't start the sign-in. Restart VerSlicer and connect again.");

    if (raw.find("Connection refused") != std::string::npos || raw.find("connection refused") != std::string::npos
        || raw.find("Could not connect") != std::string::npos || raw.find("Failed to connect") != std::string::npos)
        return AiLocale::text("Can't reach ChatGPT. Check your internet connection.");

    if (raw.find("HTTP 404") != std::string::npos)
        return AiLocale::text("That ChatGPT model is not available. Choose another one.");

    if (raw.find("timeout") != std::string::npos || raw.find("Timeout") != std::string::npos
        || raw.find("timed out") != std::string::npos)
        return AiLocale::text("Request timed out. Try again in a moment.");

    if (raw.find("Empty Ollama reply") != std::string::npos || raw.find("Empty HTTP body") != std::string::npos
        || raw.find("empty reply") != std::string::npos || raw == "Empty assistant response")
        return AiLocale::text("Got an empty reply. Try sending again.");

    if (raw.find("HTTP") != std::string::npos || raw.find("curl") != std::string::npos)
        return AiLocale::text("Couldn't talk to ChatGPT. Check the account connection and your network.");

    return wxString::FromUTF8(raw);
}

static wxString format_assistant_failure(const std::string& what, const std::string& assistant_text, bool apply_mode)
{
    if (what == "Empty assistant response")
        return format_chat_error(what);

    const bool parse_error = looks_like_json_parse_error(what);
    if (!assistant_text.empty()) {
        wxString display = wxString::FromUTF8(assistant_text);
        if (display.Length() > 600)
            display = display.Left(600) + "\n…";
        if (parse_error) {
            display += "\n\n"
                + (_L("See above for the explanation. To apply automatically, try a direct request like “turn on brim”."));
        } else if (apply_mode) {
            display += "\n\n"
                + (_L("See above for context. It wasn't applied automatically — select a model on the plate and try again."));
        } else {
            display += "\n\n"
                + (_L("Part of the reply couldn't be processed. Try sending your question again."));
        }
        return display;
    }

    if (parse_error)
        return _L("Couldn't understand the reply. Try a short request like “turn on brim”.");

    const wxString mapped = format_chat_error(what);
    if (mapped != wxString::FromUTF8(what))
        return mapped;

    return _L("Something went wrong. Try again in a moment.");
}

static wxString change_not_applied_msg(bool plate_has_model)
{
    if (!plate_has_model) {
        return _L("That wasn't applied yet. Put a model on the plate, or try a clearer request like “turn on brim”.");
    }
    return _L("That wasn't applied yet. Say the result you want, like “turn on brim”.");
}

static wxString nothing_applied_msg(bool plate_has_model)
{
    if (!plate_has_model) {
        return _L("Nothing was applied. Put a model on the plate and try again.");
    }
    return _L("Nothing was applied. Try a more specific request.");
}

static wxString cancelled_no_changes_msg()
{
    return _L("Cancelled — nothing was changed.");
}

static wxString preview_only_msg()
{
    return _L("Preview only — close the compare dialog to finish or cancel.");
}

static wxString question_mode_actions_skipped_msg()
{
    return _L("(Question mode — suggested changes were not applied.)");
}

static bool result_message_looks_jargon(const std::string& m)
{
    if (m.empty())
        return false;
    static const char* needles[] = {
        "set_config", "enable_", "sparse_", "outer_wall", "retraction_", "brim_width", "wall_loops",
        "layer_height", "preset", "options", "effective_change", "Applied mesh operation",
    };
    for (const char* n : needles) {
        if (m.find(n) != std::string::npos)
            return true;
    }
    return m.find('_') != std::string::npos && m.find(' ') == std::string::npos;
}

static wxString strip_leading_list_numbering(const wxString& line)
{
    wxString s = line;
    s          = s.Trim();
    size_t i   = 0;
    while (i < s.Length() && wxIsdigit(s[i]))
        ++i;
    if (i > 0 && i < s.Length() && (s[i] == '.' || s[i] == ')') && i + 1 < s.Length())
        return s.Mid(static_cast<long>(i + 1)).Trim();
    return s;
}

static wxString format_numbered_summary_lines(const std::vector<wxString>& lines)
{
    wxString out;
    for (size_t i = 0; i < lines.size(); ++i) {
        if (i)
            out += "\n";
        out += wxString::Format("%zu. %s", i + 1, strip_leading_list_numbering(lines[i]));
    }
    return out;
}

static bool workflow_had_effective_change(const std::vector<AssistantActionResult>& results)
{
    for (const auto& r : results) {
        if (r.success && r.effective_change && !AssistantUserFlow::result_is_navigation_only(r))
            return true;
    }
    return false;
}

static wxString summarize_applied_changes(const std::string& /*user_req*/,
                                          const std::vector<AssistantActionResult>& results)
{
    auto had_effective_change = [&]() { return workflow_had_effective_change(results); };
    auto had_noop_only = [&]() {
        bool saw_success = false;
        for (const auto& r : results) {
            if (!r.success)
                continue;
            saw_success = true;
            if (r.effective_change && !AssistantUserFlow::result_is_navigation_only(r))
                return false;
        }
        return saw_success;
    };
    const bool ko = AiLocale::korean();
    if (!had_effective_change()) {
        if (had_noop_only())
            return _L("Settings were already at the requested values — nothing changed.");
        return _L("Nothing was applied. Select a model on the plate and try again.");
    }

    std::vector<wxString> lines;
    auto add_once = [&](const wxString& line) {
        for (const auto& existing : lines)
            if (existing == line)
                return;
        lines.push_back(line);
    };

    for (const auto& r : results) {
        if (!r.success || !r.effective_change || AssistantUserFlow::result_is_navigation_only(r))
            continue;
        const std::string& m = r.message;
        if (m.find("brim") != std::string::npos || m.find("Brim") != std::string::npos)
            add_once(_L("Enabled brim — extra plastic around the bottom for better adhesion."));
        else if (m.find("enable_support") != std::string::npos || m.find("Supports") != std::string::npos)
            add_once(_L("Enabled tree supports for overhanging parts."));
        else if (m.find("outer_wall_speed") != std::string::npos || m.find("sparse_infill_speed") != std::string::npos
                 || m.find("speed") != std::string::npos)
            add_once(_L("Adjusted print speed."));
        else if (m.find("sparse_infill") != std::string::npos || m.find("wall_loops") != std::string::npos
                 || m.find("Infill") != std::string::npos)
            add_once(_L("Adjusted infill and walls to make the part stronger."));
        else if (m.find("brim_width=0") != std::string::npos)
            add_once(_L("Turned brim off."));
        else if (m.find("Rotated") != std::string::npos)
            add_once(_L("Rotated the selected model."));
        else if (m.find("Scaled selection") != std::string::npos || m.find("Scaled") != std::string::npos)
            add_once(_L("Resized the model."));
        else if (m.find("Auto-arrange") != std::string::npos || m.find("Arranged models") != std::string::npos)
            add_once(_L("Re-arranged models on the build plate."));
        else if (m.find("by-object") != std::string::npos)
            add_once(_L("Arranged models by object."));
        else if (m.find("Split model") != std::string::npos)
            add_once(_L("Split the model into separate objects."));
        else if (m.find("Added plate") != std::string::npos)
            add_once(_L("Added a new build plate."));
        else if (m.find("Applied mesh operation") != std::string::npos
                 || m.find("subtract_cylinder") != std::string::npos) {
            if (m.find("subtract") != std::string::npos || m.find("drill") != std::string::npos)
                add_once(_L("Drilled a hole in the model."));
            else if (m.find("add_handle") != std::string::npos || m.find("handle") != std::string::npos)
                add_once(_L("Added a handle to the model."));
            else if (m.find("add_rib") != std::string::npos || m.find("rib") != std::string::npos)
                add_once(_L("Added reinforcement ribs."));
            else
                add_once(_L("Modified model geometry."));
        } else if (m.find("Repaired mesh") != std::string::npos)
            add_once(_L("Repaired the mesh."));
        else if (m.find("Mirrored mesh") != std::string::npos)
            add_once(_L("Mirrored the model."));
        else if (m.find("slicing") != std::string::npos || m.find("Slicing") != std::string::npos)
            add_once(_L("Started slicing the current plate."));
        else if (m.find("retraction") != std::string::npos || m.find("stringing") != std::string::npos)
            add_once(_L("Adjusted settings to reduce stringing."));
        else if (m.find("layer_height") != std::string::npos || m.find("layer height") != std::string::npos)
            add_once(_L("Adjusted layer height."));
        else if (m.find("temperature") != std::string::npos || m.find("Temperature") != std::string::npos)
            add_once(_L("Adjusted print temperature."));
        else if (m.find("Translated") != std::string::npos || m.find("translate") != std::string::npos)
            add_once(_L("Moved the model."));
        else if (m.find("Deleted") != std::string::npos || m.find("delete") != std::string::npos)
            add_once(_L("Deleted the selected model."));
        else if (!m.empty() && !result_message_looks_jargon(m))
            add_once(strip_leading_list_numbering(wxString::FromUTF8(m)));
        else if (!m.empty())
            add_once(_L("Print settings updated."));
    }

    if (lines.empty())
        add_once(_L("Print settings updated."));

    return format_numbered_summary_lines(lines);
}

static std::string assistant_history_content(const std::string& assistant_text, bool apply_mode)
{
    if (apply_mode)
        return assistant_text;
    try {
        nlohmann::json hist = AssistantActionPipeline::extract_from_assistant_text(assistant_text);
        AssistantActionPipeline::strip_actions_for_question_history(hist);
        if (hist.contains("message") && hist["message"].is_string())
            return hist["message"].get<std::string>();
    } catch (...) {
        BOOST_LOG_TRIVIAL(warning) << "Assistant chat: failed to strip actions from question history";
    }
    return std::string("(assistant reply — actions omitted from history)");
}

static void push_assistant_history_stub(std::vector<AssistantMessage>& messages, const std::string& stub)
{
    messages.push_back({"assistant", stub});
}

static std::string parse_failure_history_stub(const std::string& err_what)
{
    if (err_what.find("unexpected end of input") != std::string::npos
        || err_what.find("Empty assistant response") != std::string::npos)
        return "(assistant reply could not be parsed — empty or incomplete JSON omitted from history)";
    return std::string("(assistant reply could not be parsed — omitted from history: ") + err_what + ")";
}
static void drop_last_assistant_message(std::vector<AssistantMessage>& messages)
{
    for (auto it = messages.rbegin(); it != messages.rend(); ++it) {
        if (it->role == "assistant") {
            messages.erase(std::next(it).base());
            return;
        }
    }
}

static wxString completion_status_for_reply(const wxString& /*reply*/, bool apply_mode)
{
    return apply_mode ? _L("Done") : _L("Answer ready");
}

// Strip a trailing incomplete UTF-8 sequence so a partial stream buffer can be
// converted without wxString::FromUTF8 rejecting the whole string.
static std::string utf8_complete_prefix(std::string s)
{
    size_t i = s.size();
    size_t trailing = 0;
    while (i > 0 && trailing < 4) {
        const unsigned char c = static_cast<unsigned char>(s[i - 1]);
        if ((c & 0x80) == 0)
            return s; // ends on ASCII — complete
        if ((c & 0xC0) == 0xC0) {
            // Lead byte: check whether its sequence is complete.
            size_t need = 2;
            if ((c & 0xF0) == 0xE0)
                need = 3;
            else if ((c & 0xF8) == 0xF0)
                need = 4;
            if (trailing + 1 < need)
                s.resize(i - 1); // incomplete sequence — drop it
            return s;
        }
        // Continuation byte — keep scanning backwards.
        ++trailing;
        --i;
    }
    return s;
}

// Best-effort live preview of a streaming reply: JSON replies stream the
// partial "message" string value; plain-text replies stream verbatim.
static wxString streaming_preview_text(const std::string& buf)
{
    std::string t = buf;
    boost::trim_left(t);
    const bool looks_json = !t.empty() && (t[0] == '{' || t.rfind("```", 0) == 0);
    if (!looks_json)
        return wxString::FromUTF8(utf8_complete_prefix(buf));

    const size_t key = t.find("\"message\"");
    if (key == std::string::npos)
        return {};
    const size_t colon = t.find(':', key + 9);
    if (colon == std::string::npos)
        return {};
    const size_t quote = t.find('"', colon + 1);
    if (quote == std::string::npos)
        return {};
    std::string out;
    bool        esc = false;
    for (size_t i = quote + 1; i < t.size(); ++i) {
        const char c = t[i];
        if (esc) {
            switch (c) {
            case 'n': out += '\n'; break;
            case 't': out += '\t'; break;
            case 'r': break;
            default: out += c; break;
            }
            esc = false;
            continue;
        }
        if (c == '\\') {
            esc = true;
            continue;
        }
        if (c == '"')
            break;
        out += c;
    }
    return wxString::FromUTF8(utf8_complete_prefix(out));
}

// The model often replies with a fenced action JSON. Show the sentence, not the blob.
static std::string chat_visible_reply(const std::string& raw)
{
    if (raw.find("```") == std::string::npos && raw.find("\"message\"") == std::string::npos
        && (raw.empty() || raw.front() != '{'))
        return raw;
    try {
        const nlohmann::json root = AssistantActionExecutor::extract_action_json(raw);
        if (root.contains("message") && root["message"].is_string()) {
            const std::string msg = root["message"].get<std::string>();
            if (!msg.empty() && msg != raw && msg.find("```") == std::string::npos)
                return msg;
        }
    } catch (...) {
    }
    const wxString preview = streaming_preview_text(raw);
    if (!preview.empty())
        return std::string(preview.utf8_string());
    return raw;
}

// Most recently created panel; the agent loop routes makerworld_find_and_print
// through it so the orchestrator always runs with real chat/busy callbacks.
AssistantChatPanel* g_active_chat_panel = nullptr;

} // namespace

AssistantChatPanel* AssistantChatPanel::active_panel()
{
    return g_active_chat_panel;
}

void AssistantChatPanel::post_assistant_note(const wxString& text, bool is_error)
{
    append_chat_message(ChatMessageRole::Assistant, text, is_error ? ChatMessageKind::Error : ChatMessageKind::Normal);
}

static bool process_makerworld_actions(nlohmann::json& root, wxWindow* parent, bool apply_mode,
                                       const std::string& user_req, MakerWorldFlowUiCallbacks callbacks)
{
    if (!root.contains("actions") || !root["actions"].is_array())
        return false;

    bool handled = false;
    nlohmann::json kept = nlohmann::json::array();
    for (const auto& action : root["actions"]) {
        // Route MakerWorld actions through the shared executor helper so the single-shot
        // chat path and the agent loop stay in sync (see MakerWorldImportFlow::run_agent_action).
        if (MakerWorldImportFlow::run_agent_action(action, parent, apply_mode, user_req, callbacks))
            handled = true;
        else
            kept.push_back(action);
    }
    root["actions"] = kept;
    return handled;
}

AssistantChatPanel::AssistantChatPanel(wxWindow* parent, bool show_header)
    : wxPanel(parent, wxID_ANY)
    , m_client("chatgpt")
    , m_alive(std::make_shared<std::atomic<bool>>(true))
    , m_show_header(show_header)
{
    SlicePilotUi::apply_panel_chrome(this);

    auto* topsizer = new wxBoxSizer(wxVERTICAL);

    // Header (small, chat-like).
    if (m_show_header) {
        m_header = new wxPanel(this);
        m_header->SetBackgroundColour(SlicePilotUi::Theme::surface_alt());
        auto* header_sizer = new wxBoxSizer(wxHORIZONTAL);
        m_collapse_btn     = new wxButton(m_header, wxID_ANY, "–", wxDefaultPosition, wxSize(FromDIP(26), FromDIP(22)));
        m_title            = new wxStaticText(m_header, wxID_ANY,
            _L("AI Assistant"));
        m_title->SetForegroundColour(SlicePilotUi::Theme::text());
        header_sizer->Add(m_collapse_btn, 0, wxALIGN_CENTER_VERTICAL | wxRIGHT, FromDIP(6));
        header_sizer->Add(m_title, 1, wxALIGN_CENTER_VERTICAL);
        m_header->SetSizer(header_sizer);
        topsizer->Add(m_header, 0, wxEXPAND);
    }

    // Body — match Verslicer dialog margins and flat panels
    m_body = new wxPanel(this);
    m_body->SetBackgroundColour(SlicePilotUi::Theme::background());
    auto* body_sizer = new wxBoxSizer(wxVERTICAL);
    // Toolbar — two rows so the narrow right-docked panel doesn't clip the
    // longer translated "Reset" label or squeeze the model/mode combos into double-border
    // looking boxes.
    const int pad       = SlicePilotUi::content_side_margin_dip(m_body, false);
    const int gap       = FromDIP(8);
    const int row_h     = FromDIP(28);
    const int compose_h = FromDIP(32);

    auto* toolbar = new wxBoxSizer(wxVERTICAL);

    auto* model_row = new wxBoxSizer(wxHORIZONTAL);
    auto* model_key = new wxStaticText(m_body, wxID_ANY, _L("Model"));
    model_key->SetForegroundColour(SlicePilotUi::Theme::text_muted());
    model_key->SetFont(Label::Body_13);
    m_model_combo = new ComboBox(m_body, wxID_ANY, wxEmptyString, wxDefaultPosition,
                                 wxDefaultSize, 0, nullptr, wxCB_READONLY);
    SlicePilotUi::style_orca_combobox(m_model_combo);
    m_model_combo->SetFont(Label::Body_13);
    m_model_combo->GetDropDown().SetFont(Label::Body_13);
    m_model_combo->SetMinSize(wxSize(FromDIP(88), row_h));
    m_model_combo->SetMaxSize(wxSize(-1, row_h));
    m_model_combo->Append("ChatGPT");
    SlicePilotUi::sync_combobox_selection(m_model_combo, 0);

    ChatGptAccountBar::Callbacks account_cb;
    account_cb.notify = [this](const wxString& text) {
        append_chat(_L("System"), text);
        set_status_text(text.BeforeFirst('\n'));
    };
    account_cb.format_error = [](const std::string& raw) { return format_chat_error(raw); };
    account_cb.signed_in    = [this]() {
        refresh_connected_ui();
        update_system_welcome_in_chat();
        set_status_text(_L("Ready"));
        m_model_poll_failures = 0;
        refresh_models();
        focus_input();
    };
    account_cb.signed_out = [this]() {
        m_available_models.clear();
        m_model.clear();
        update_model_label_ui();
        refresh_connected_ui();
        update_system_welcome_in_chat();
        set_status_text(AiLocale::text("ChatGPT signed out."));
    };
    account_cb.relayout = [this]() {
        if (m_body)
            m_body->Layout();
    };
    m_account_bar = std::make_unique<ChatGptAccountBar>(m_body, row_h, std::move(account_cb));

    auto* mode_row = new wxBoxSizer(wxHORIZONTAL);
    // Two buttons side by side, like the Global / Objects switch: both choices are always visible.
    const auto mode_button = [&](const wxString& label, const wxString& tip, bool apply) {
        auto* btn = new Button(m_body, label);
        btn->SetToolTip(tip);
        btn->SetMinSize(wxSize(FromDIP(64), row_h));
        btn->Bind(wxEVT_BUTTON, [this, apply](wxCommandEvent&) {
            if (!m_busy)
                set_assistant_mode(apply);
        });
        return btn;
    };
    m_explain_btn = mode_button(_L("Explain"), _L("Only explains. Nothing in the slicer is changed."), false);
    m_change_btn  = mode_button(_L("Change"), _L("Makes the changes you ask for. You see settings before they are applied."), true);

    m_reset_btn = new Button(m_body, AiLocale::text("New chat"));
    SlicePilotUi::style_secondary_button(m_reset_btn);
    m_reset_btn->SetStyle(ButtonStyle::Regular, ButtonType::Compact);
    m_reset_btn->SetFont(Label::Body_13);
    m_reset_btn->SetPaddingSize(wxSize(FromDIP(10), FromDIP(4)));
    {
        wxClientDC dc(m_reset_btn);
        dc.SetFont(m_reset_btn->GetFont());
        wxSize te;
        dc.GetTextExtent(m_reset_btn->GetLabel(), &te.x, &te.y);
        // Width must fit the translated "Reset" label; do not clamp MaxSize or Compact padding clips it.
        const int reset_w = std::max(te.x + FromDIP(20), FromDIP(56));
        m_reset_btn->SetMinSize(wxSize(reset_w, row_h));
    }
    const int reset_w = std::max(m_reset_btn->GetMinSize().x, m_reset_btn->GetBestSize().x);
    m_reset_btn->SetMinSize(wxSize(reset_w, row_h));

    // One compact settings row: mode and model side by side, then New chat.
    // The text labels move into tooltips so the narrow docked panel keeps
    // its height for the conversation.
    model_key->Hide();
    m_model_combo->SetToolTip(AiLocale::text("ChatGPT model"));
    (void) model_row;
    mode_row->Add(m_explain_btn, 1, wxEXPAND | wxALIGN_CENTER_VERTICAL);
    mode_row->Add(m_change_btn, 1, wxEXPAND | wxALIGN_CENTER_VERTICAL);
    mode_row->AddSpacer(gap);
    mode_row->Add(m_model_combo, 3, wxEXPAND | wxALIGN_CENTER_VERTICAL);
    mode_row->AddSpacer(gap);
    mode_row->Add(m_reset_btn, 0, wxALIGN_CENTER_VERTICAL);

    toolbar->Add(m_account_bar->sizer(), 0, wxEXPAND);
    toolbar->Add(mode_row, 0, wxEXPAND | wxTOP, FromDIP(8));
    body_sizer->Add(toolbar, 0, wxEXPAND | wxLEFT | wxRIGHT | wxTOP, pad);

    auto* toolbar_rule = new wxPanel(m_body, wxID_ANY, wxDefaultPosition, wxSize(-1, std::max(1, FromDIP(1))));
    toolbar_rule->SetBackgroundColour(SlicePilotUi::Theme::border());
    body_sizer->Add(toolbar_rule, 0, wxEXPAND | wxLEFT | wxRIGHT | wxTOP, FromDIP(6));

    // Chat transcript: bubble list (user right, assistant/system left)
    m_history_list = new AssistantChatMessageList(m_body);
    body_sizer->Add(m_history_list, 1, wxEXPAND | wxLEFT | wxRIGHT | wxTOP, FromDIP(10));

    // Pipeline progress strip (hidden unless an orchestrator job is active):
    // step label + progress gauge + stop button.
    m_pipeline_panel = new wxPanel(m_body, wxID_ANY);
    m_pipeline_panel->SetBackgroundColour(SlicePilotUi::Theme::surface_alt());
    {
        auto* strip = new wxBoxSizer(wxHORIZONTAL);
        m_pipeline_step_label = new wxStaticText(m_pipeline_panel, wxID_ANY, wxEmptyString,
                                                 wxDefaultPosition, wxDefaultSize, wxST_ELLIPSIZE_END);
        m_pipeline_step_label->SetForegroundColour(SlicePilotUi::Theme::text());
        m_pipeline_step_label->SetFont(Label::Body_13);
        m_pipeline_step_label->SetBackgroundColour(SlicePilotUi::Theme::surface_alt());
        // Keep the step label from stealing width from the gauge on narrow panels.
        m_pipeline_step_label->SetMinSize(wxSize(FromDIP(72), -1));

        // ProgressBar clamps its height to a 14px minimum, so pass a matching
        // height and set the radius to half of it for a clean pill shape (a smaller
        // radius on the clamped height renders as a boxy outline). The widget's own
        // background defaults to white, which bleeds through the rounded corners on
        // the dark strip — repaint it with the strip colour so corners blend.
        const int gauge_h = std::max(FromDIP(14), 14);
        m_pipeline_gauge  = new ProgressBar(m_pipeline_panel, wxID_ANY, 100, wxDefaultPosition,
                                            wxSize(FromDIP(80), gauge_h));
        m_pipeline_gauge->SetBackgroundColour(SlicePilotUi::Theme::surface_alt());
        m_pipeline_gauge->SetMinSize(wxSize(FromDIP(64), gauge_h));
        m_pipeline_gauge->SetProgressBackgroundColour(SlicePilotUi::Theme::border());
        m_pipeline_gauge->SetProgressForedColour(SlicePilotUi::Theme::primary());
        m_pipeline_gauge->SetRadius(gauge_h / 2.0);

        m_pipeline_stop_btn = new Button(m_pipeline_panel, AiLocale::text("Stop"));
        SlicePilotUi::style_secondary_button(m_pipeline_stop_btn);
        m_pipeline_stop_btn->SetStyle(ButtonStyle::Regular, ButtonType::Compact);
        m_pipeline_stop_btn->SetFont(Label::Body_13);
        m_pipeline_stop_btn->SetPaddingSize(wxSize(FromDIP(10), FromDIP(4)));
        {
            wxClientDC dc(m_pipeline_stop_btn);
            dc.SetFont(m_pipeline_stop_btn->GetFont());
            wxSize te;
            dc.GetTextExtent(m_pipeline_stop_btn->GetLabel(), &te.x, &te.y);
            m_pipeline_stop_btn->SetMinSize(wxSize(std::max(te.x + FromDIP(20), FromDIP(48)), row_h));
        }

        strip->Add(m_pipeline_gauge, 1, wxALIGN_CENTER_VERTICAL | wxLEFT | wxRIGHT, FromDIP(10));
        strip->Add(m_pipeline_stop_btn, 0, wxALIGN_CENTER_VERTICAL | wxRIGHT, FromDIP(10));

        auto* strip_col = new wxBoxSizer(wxVERTICAL);
        m_pipeline_step_label->SetMinSize(wxSize(-1, -1));
        strip_col->Add(m_pipeline_step_label, 0, wxEXPAND | wxLEFT | wxRIGHT | wxTOP, FromDIP(10));
        strip_col->Add(strip, 0, wxEXPAND | wxTOP | wxBOTTOM, FromDIP(6));
        m_pipeline_panel->SetSizer(strip_col);
    }
    m_pipeline_panel->Hide();
    body_sizer->Add(m_pipeline_panel, 0, wxEXPAND | wxLEFT | wxRIGHT | wxTOP, pad);

    // Footer: input row + status (aligned under input, vertically centered)
    auto* footer_block = new wxBoxSizer(wxVERTICAL);
    auto* footer_row = new wxBoxSizer(wxHORIZONTAL);

    m_input_field = new TextInput(m_body, wxEmptyString, wxEmptyString, wxEmptyString,
                                  wxDefaultPosition, wxSize(-1, compose_h), wxTE_PROCESS_ENTER);
    m_input_field->SetCornerRadius(FromDIP(6));
    m_input_field->SetMinSize(wxSize(-1, compose_h));
    m_input_field->AllowContextMenu(true);
    m_input_ctrl = m_input_field->GetTextCtrl();
    m_input_ctrl->SetHint(wxEmptyString);
    wxGetApp().UpdateDarkUI(m_input_field);
    wxGetApp().UpdateDarkUI(m_input_ctrl);
    // Re-elide the placeholder whenever the compose row is resized.
    m_input_field->Bind(wxEVT_SIZE, [this](wxSizeEvent& evt) {
        evt.Skip();
        CallAfter([this]() { update_input_hint(); });
    });

    footer_row->Add(m_input_field, 1, wxEXPAND | wxALIGN_CENTER_VERTICAL | wxRIGHT, gap);

    m_voice_btn = new Button(m_body, AiLocale::text("Mic"));
    SlicePilotUi::style_secondary_button(m_voice_btn);
    m_voice_btn->SetStyle(ButtonStyle::Regular, ButtonType::Compact);
    m_voice_btn->SetFont(Label::Body_13);
    m_voice_btn->SetPaddingSize(wxSize(FromDIP(10), FromDIP(4)));
    footer_row->Add(m_voice_btn, 0, wxALIGN_CENTER_VERTICAL | wxRIGHT, gap);

    m_send_btn = new Button(m_body, _L("Send"));
    SlicePilotUi::style_primary_button(m_send_btn);
    m_send_btn->SetStyle(ButtonStyle::Confirm, ButtonType::Compact);
    m_send_btn->SetPaddingSize(wxSize(FromDIP(14), FromDIP(6)));
    footer_row->Add(m_send_btn, 0, wxALIGN_CENTER_VERTICAL);

    footer_block->Add(footer_row, 0, wxEXPAND);

    m_status_host = new wxPanel(m_body, wxID_ANY);
    m_status_host->SetBackgroundColour(SlicePilotUi::Theme::background());
    auto* status_row = new wxBoxSizer(wxHORIZONTAL);
    m_status = new wxStaticText(m_status_host, wxID_ANY,
                                _L("Ready"),
                                wxDefaultPosition, wxDefaultSize, wxST_ELLIPSIZE_END);
    m_status->SetForegroundColour(SlicePilotUi::Theme::text_muted());
    m_status->SetFont(Label::Body_13);
    status_row->Add(m_status, 1, wxEXPAND | wxALIGN_CENTER_VERTICAL);
    m_status_host->SetSizer(status_row);

    footer_block->Add(m_status_host, 0, wxEXPAND | wxTOP, FromDIP(6));
    body_sizer->Add(footer_block, 0, wxEXPAND | wxLEFT | wxRIGHT | wxTOP | wxBOTTOM, pad);

    m_body->SetSizer(body_sizer);
    topsizer->Add(m_body, 1, wxEXPAND);

    SetSizer(topsizer);

    m_send_btn->Bind(wxEVT_BUTTON, &AssistantChatPanel::on_send, this);
    m_voice_btn->Bind(wxEVT_BUTTON, [this](wxCommandEvent&) { toggle_voice(); });
    m_input_ctrl->Bind(wxEVT_TEXT_ENTER, &AssistantChatPanel::on_send, this);
    // TextInput swallows the right-click menu, and on macOS Cmd+V is taken by the
    // app before this field sees it. Handle clipboard keys and a small edit menu here.
    auto copy_selection = [this]() {
        if (!m_input_ctrl)
            return;
        const wxString selected = m_input_ctrl->GetStringSelection();
        if (selected.empty() || !wxTheClipboard->Open())
            return;
        wxTheClipboard->SetData(new wxTextDataObject(selected));
        wxTheClipboard->Close();
    };
    auto paste_clipboard = [this]() {
        if (!m_input_ctrl || !wxTheClipboard->Open())
            return;
        wxTextDataObject data;
        if (wxTheClipboard->GetData(data))
            m_input_ctrl->WriteText(data.GetText());
        wxTheClipboard->Close();
    };
    m_input_ctrl->Bind(wxEVT_CHAR_HOOK, [this, copy_selection, paste_clipboard](wxKeyEvent& e) {
        const bool command = e.CmdDown() && !e.AltDown() && !e.ShiftDown();
        if (command && m_input_ctrl) {
            const int key  = e.GetUnicodeKey();
            const int code = e.GetKeyCode();
            const auto matches = [&](int letter) {
                return key == letter || key == (letter + 32) || code == letter || code == (letter + 32);
            };
            if (matches('V')) {
                paste_clipboard();
                return;
            }
            if (matches('C')) {
                copy_selection();
                return;
            }
            if (matches('X')) {
                long from = 0, to = 0;
                m_input_ctrl->GetSelection(&from, &to);
                copy_selection();
                if (from != to)
                    m_input_ctrl->Remove(from, to);
                return;
            }
            if (matches('A')) {
                m_input_ctrl->SelectAll();
                return;
            }
        }
        e.Skip();
    });
    m_input_ctrl->Bind(wxEVT_RIGHT_DOWN, [this](wxMouseEvent&) {
        if (!m_input_ctrl)
            return;
        wxMenu menu;
        menu.Append(wxID_CUT);
        menu.Append(wxID_COPY);
        menu.Append(wxID_PASTE);
        menu.AppendSeparator();
        menu.Append(wxID_SELECTALL);
        const bool has_selection = !m_input_ctrl->GetStringSelection().IsEmpty();
        menu.Enable(wxID_CUT, has_selection);
        menu.Enable(wxID_COPY, has_selection);
        m_input_ctrl->PopupMenu(&menu);
    });
    m_input_ctrl->Bind(wxEVT_MENU, [this, copy_selection](wxCommandEvent&) {
        if (!m_input_ctrl)
            return;
        long from = 0, to = 0;
        m_input_ctrl->GetSelection(&from, &to);
        copy_selection();
        if (from != to)
            m_input_ctrl->Remove(from, to);
    }, wxID_CUT);
    m_input_ctrl->Bind(wxEVT_MENU, [copy_selection](wxCommandEvent&) { copy_selection(); }, wxID_COPY);
    m_input_ctrl->Bind(wxEVT_MENU, [paste_clipboard](wxCommandEvent&) { paste_clipboard(); }, wxID_PASTE);
    m_input_ctrl->Bind(wxEVT_MENU, [this](wxCommandEvent&) { if (m_input_ctrl) m_input_ctrl->SelectAll(); }, wxID_SELECTALL);
    if (m_collapse_btn)
        m_collapse_btn->Bind(wxEVT_BUTTON, [this](wxCommandEvent&) { set_collapsed(!m_collapsed); });

    m_model_combo->Bind(wxEVT_COMBOBOX, [this](wxCommandEvent& e) {
        const int sel = e.GetSelection();
        if (sel >= 0 && sel < static_cast<int>(m_model_combo->GetCount())) {
            m_model = normalize_assistant_model_tag(m_model_combo->GetString(static_cast<unsigned>(sel)).utf8_string());
            if (m_assist_controller)
                m_assist_controller->set_model(m_model);
            save_settings();
        }
        e.Skip();
    });
    m_reset_btn->Bind(wxEVT_BUTTON, [this](wxCommandEvent&) { reset_conversation(); });
    m_pipeline_stop_btn->Bind(wxEVT_BUTTON, [this](wxCommandEvent&) { cancel_inflight(); });

    load_settings();
    refresh_connected_ui();
    update_send_button_chrome();
    refresh_voice_button();
    reset_conversation();
    set_status_text(_L("Ready"));

    m_poll_timer = new wxTimer(this);
    m_poll_timer->Bind(wxEVT_TIMER, [this](wxTimerEvent&) {
        if (!m_alive->load() || wxGetApp().is_closing())
            return;
        refresh_models();
    });

    g_active_chat_panel = this;

    m_account_bar->refresh();
    ensure_assistant_ready();
}

AssistantChatPanel::~AssistantChatPanel()
{
    if (g_active_chat_panel == this)
        g_active_chat_panel = nullptr;
    m_alive->store(false);
    ++m_request_gen;
    AssistantClient::cancel_active_requests(AssistantCancelDomain::Chat);
    if (m_assist_controller) {
        m_assist_controller->cancel();
        m_assist_controller.reset();
    }
    if (m_orchestrator) {
        // Cancel any in-flight print job so pending searches stop and the shared
        // import/slice registries are released before the panel goes away.
        m_orchestrator->cancel();
        m_orchestrator.reset();
    }
    if (m_poll_timer) {
        m_poll_timer->Stop();
        m_poll_timer = nullptr;
    }
    if (!wxTheApp || !wxGetApp().is_closing())
        AssistantProcessingNotice::hide(wxGetApp().plater());
    SetEvtHandlerEnabled(false);
}

void AssistantChatPanel::schedule_model_poll(int delay_ms)
{
    if (!m_poll_timer || !m_alive->load())
        return;
    m_poll_timer->StartOnce(delay_ms);
}

void AssistantChatPanel::trim_message_history()
{
    constexpr size_t kMaxTurns = 40;
    if (m_messages.size() <= 1)
        return;
    const size_t keep = 1 + kMaxTurns * 2;
    if (m_messages.size() <= keep)
        return;
    std::vector<AssistantMessage> trimmed;
    trimmed.reserve(keep);
    trimmed.push_back(m_messages.front());
    trimmed.insert(trimmed.end(), m_messages.end() - (keep - 1), m_messages.end());
    m_messages.swap(trimmed);
}

wxString AssistantChatPanel::thinking_role_label() const
{
    return _L("Working");
}

void AssistantChatPanel::begin_thinking_block()
{
    if (!m_history_list || m_history_list->has_pending())
        return;
    m_last_thinking_line.clear();
    m_history_list->begin_pending(thinking_role_label());
}

void AssistantChatPanel::append_thinking_line(const wxString& line)
{
    if (line.IsEmpty() || !m_history_list)
        return;
    if (line == m_last_thinking_line)
        return;
    m_last_thinking_line = line;
    if (!m_history_list->has_pending())
        m_history_list->begin_pending(thinking_role_label());
    m_history_list->append_pending_line(line);
}

void AssistantChatPanel::append_thinking_text(const wxString& text)
{
    if (text.IsEmpty())
        return;
    wxString trimmed = text;
    trimmed.Trim();
    append_thinking_line(trimmed);
}

void AssistantChatPanel::clear_thinking_block()
{
    if (m_history_list)
        m_history_list->clear_pending();
}

void AssistantChatPanel::commit_thinking_block()
{
    if (m_history_list)
        m_history_list->commit_pending();
}

namespace {
bool s_next_submit_only_explains = false;
} // namespace

void AssistantChatPanel::next_submit_only_explains()
{
    s_next_submit_only_explains = true;
}

void AssistantChatPanel::submit_text_and_send(const wxString& text)
{
    const bool only_explain = std::exchange(s_next_submit_only_explains, false);
    if (!m_input_ctrl)
        return;
    if (m_busy) {
        // Sending now would press Stop on the running job.
        append_chat(_L("System"), _L("The assistant is still working. Ask this again when it is done."));
        return;
    }
    const wxString draft = m_input_ctrl->GetValue();
    m_input_ctrl->SetValue(text);
    m_only_explain_once = only_explain;
    wxCommandEvent evt;
    on_send(evt);
    m_only_explain_once = false;
    // Sent: give back what the user was typing.
    if (!draft.empty() && m_input_ctrl->GetValue().empty())
        m_input_ctrl->SetValue(draft);
}

void AssistantChatPanel::set_input_text(const wxString& text)
{
    if (!m_input_ctrl)
        return;
    m_input_ctrl->SetValue(text);
    m_input_ctrl->SetFocus();
}

void AssistantChatPanel::focus_input()
{
    if (!m_input_ctrl)
        return;
    m_input_ctrl->SetFocus();
    m_input_ctrl->SetInsertionPointEnd();
}

void AssistantChatPanel::set_collapsed(bool collapsed)
{
    m_collapsed = collapsed;
    if (m_body)
        m_body->Show(!collapsed);
    if (m_collapse_btn)
        m_collapse_btn->SetLabel(collapsed ? "+" : "–");
    Layout();
    if (GetParent())
        GetParent()->Layout();
}

std::string AssistantChatPanel::resolve_installed_model(const std::vector<std::string>& models, const std::string& want) const
{
    if (models.empty())
        return normalize_assistant_model_tag(want);
    return pick_installed_assistant_model(models, want);
}

void AssistantChatPanel::update_model_label_ui()
{
    if (!m_model_combo)
        return;
    // Rebuild the selector from the installed models; fall back to the single
    // configured model while the list is still loading.
    m_model_combo->Clear();
    int sel = 0;
    if (m_available_models.empty()) {
        m_model_combo->Append(wxString::FromUTF8(m_model));
    } else {
        for (size_t i = 0; i < m_available_models.size(); ++i) {
            m_model_combo->Append(wxString::FromUTF8(m_available_models[i]));
            if (m_available_models[i] == m_model)
                sel = static_cast<int>(i);
        }
    }
    SlicePilotUi::sync_combobox_selection(m_model_combo, sel);
}

void AssistantChatPanel::load_settings()
{
    m_client.set_base_url(assistant_host_from_config());
    m_model = assistant_model_from_config();
    if (!wxGetApp().app_config) {
        update_model_label_ui();
        return;
    }
    const std::string saved_model = wxGetApp().app_config->get(kAssistantConfigSection, kAssistantModelKey);
    if (!saved_model.empty())
        m_model = normalize_assistant_model_tag(saved_model);
    if (!m_available_models.empty())
        m_model = resolve_installed_model(m_available_models, m_model);
    update_model_label_ui();
    const std::string mode = wxGetApp().app_config->get(kAssistantConfigSection, kAssistantModeKey);
    if (mode == kModeQuestion || mode == kAssistantModeQuestion)
        m_apply_mode = false;
    else
        m_apply_mode = true;
    refresh_mode_ui();
}

void AssistantChatPanel::save_settings()
{
    if (!wxGetApp().app_config)
        return;
    wxGetApp().app_config->set(kAssistantConfigSection, kAssistantModelKey, normalize_assistant_model_tag(m_model));
    const char* mode_str = m_apply_mode ? kModeAssist : kModeQuestion;
    wxGetApp().app_config->set(kAssistantConfigSection, kAssistantModeKey, mode_str);
    wxGetApp().app_config->save();
}

wxString AssistantChatPanel::system_welcome_message() const
{
    if (!ChatGptAccount::linked()) {
        return _L("The assistant answers questions about printing and changes settings for you. It uses your ChatGPT Plus or Pro "
                  "account: press Connect ChatGPT above to start.");
    }
    if (m_apply_mode) {
        return _L("Say what you want: rotate it, make it stronger, stop the corners lifting. You see settings before they are applied.");
    }
    return _L("Ask anything about printing. Nothing will be changed.");
}

void AssistantChatPanel::refresh_mode_ui()
{
    for (Button* btn : {m_explain_btn, m_change_btn}) {
        if (!btn)
            continue;
        const bool selected = (btn == m_change_btn) == m_apply_mode;
        if (selected)
            SlicePilotUi::style_primary_button(btn);
        else
            SlicePilotUi::style_secondary_button(btn);
        btn->SetStyle(selected ? ButtonStyle::Confirm : ButtonStyle::Regular, ButtonType::Parameter);
        btn->SetFont(Label::Body_13);
        btn->SetMinSize(wxSize(FromDIP(64), FromDIP(28)));
        btn->Refresh();
    }
    if (m_input_ctrl) {
        if (m_apply_mode) {
            m_input_hint_full = _L("e.g. rotate 45°, scale to 50%, make it stronger, reduce corner warping");
        } else {
            m_input_hint_full = _L("e.g. What is a brim? When do I need supports?");
        }
        update_input_hint();
    }
}

void AssistantChatPanel::update_input_hint()
{
    if (!m_input_ctrl || m_input_hint_full.IsEmpty())
        return;
    const int avail = m_input_ctrl->GetClientSize().GetWidth() - FromDIP(8);
    wxString  hint  = m_input_hint_full;
    if (avail > FromDIP(40)) {
        wxClientDC dc(m_input_ctrl);
        dc.SetFont(m_input_ctrl->GetFont());
        hint = wxControl::Ellipsize(m_input_hint_full, dc, wxELLIPSIZE_END, avail);
    }
    m_input_ctrl->SetHint(hint);
    // The full example list stays reachable via the tooltip when elided.
    m_input_ctrl->SetToolTip(hint == m_input_hint_full ? wxString{} : m_input_hint_full);
}

void AssistantChatPanel::refresh_connected_ui()
{
    // Before the account is connected there is one thing to do, and the connect
    // button already says it: no model list and no status line.
    const bool linked = ChatGptAccount::linked();
    if (m_model_combo)
        m_model_combo->Show(linked);
    if (m_status_host)
        m_status_host->Show(linked && !m_busy);
    if (m_body)
        m_body->Layout();
}

void AssistantChatPanel::show_examples()
{
    if (!m_history_list)
        return;
    const std::vector<wxString> examples = m_apply_mode
        ? std::vector<wxString>{_L("Will this print well?"), _L("Make it stronger"), _L("Rotate it 45 degrees")}
        : std::vector<wxString>{_L("What is a brim?"), _L("When do I need supports?"), _L("Why do corners lift?")};
    m_history_list->set_quick_replies(examples, [this](const wxString& text) { submit_text_and_send(text); });
}

void AssistantChatPanel::undo_last_change()
{
    if (m_busy)
        return;
    const AssistantActionResult r = AssistantUserFlow::apply_flow_action({{"type", "rollback_apply"}}, wxGetApp().plater());
    if (r.success) {
        const wxString note = _L("Put the last settings back.");
        append_chat(_L("Assistant"), note);
        remember_turn("assistant", into_u8(note));
    }
}

void AssistantChatPanel::remember_turn(const char* role, const std::string& text)
{
    constexpr size_t kTurns = 8, kChars = 1500;
    m_conversation.push_back({role, assistant_utf8_prefix(text, kChars)});
    if (m_conversation.size() > kTurns)
        m_conversation.erase(m_conversation.begin(), m_conversation.end() - kTurns);
}

void AssistantChatPanel::set_status_text(const wxString& text, bool show_unlinked)
{
    if (!m_status)
        return;
    if (m_status_host && !m_busy && !ChatGptAccount::linked())
        m_status_host->Show(show_unlinked);
    // Single-line status; long text ellipsizes (wxST_ELLIPSIZE_END) with the
    // full message available as a tooltip.
    wxString label = text;
    if (label.Find('\n') != wxNOT_FOUND)
        label = label.BeforeFirst('\n').Trim();
    if (m_status->GetLabel() == label)
        return;
    m_status->SetLabel(label);
    m_status->SetToolTip(text);
    if (m_status_host)
        m_status_host->Layout();
    if (m_body)
        m_body->Layout();
}

void AssistantChatPanel::set_assistant_mode(bool apply_mode)
{
    if (m_apply_mode == apply_mode)
        return;
    m_apply_mode = apply_mode;
    save_settings();
    refresh_mode_ui();
    update_system_welcome_in_chat();
    if (m_conversation.empty())
        show_examples();
}

void AssistantChatPanel::update_system_welcome_in_chat()
{
    if (!m_history_list)
        return;
    m_history_list->set_first_system_message(system_welcome_message());
}

void AssistantChatPanel::reset_conversation()
{
    ++m_request_gen;
    if (m_assist_controller && m_assist_controller->is_running())
        m_assist_controller->cancel();
    // Before the history is cleared: it says "Cancelled." in the chat. A job that waits for
    // an answer would take the next message as that answer.
    if (m_orchestrator && m_orchestrator->is_active())
        m_orchestrator->cancel();
    set_busy(false);
    hide_pipeline_progress();
    m_conversation.clear();
    m_messages.clear();
    m_messages.push_back({"system", AssistantActionExecutor::build_system_prompt(m_apply_mode)});
    m_stream_buf.clear();
    if (m_history_list)
        m_history_list->clear();
    append_chat(_L("System"), system_welcome_message());
    show_examples();
    if (!ChatGptAccount::linked())
        set_status_text(AiLocale::text("Connect a ChatGPT account."));
    else
        set_status_text(_L("Ready"));
}

void AssistantChatPanel::ensure_assistant_ready()
{
    if (!ChatGptAccount::linked())
        return;
    refresh_models();
}

void AssistantChatPanel::refresh_models()
{
    if (!m_alive->load() || wxGetApp().is_closing())
        return;
    if (m_model_poll_failures >= kMaxModelPollFailures)
        return;
    if (m_status)
        set_status_text(_L("Loading models…"));
    m_client.set_base_url(assistant_host_from_config());
    const auto alive = m_alive;
    wxWeakRef<wxWindow> weak(this);
    m_client.list_models([alive, weak](const std::vector<std::string>& models, const std::string& error) {
        post_to_ui([alive, weak, models, error]() {
            if (!alive->load() || wxGetApp().is_closing())
                return;
            auto* panel = dynamic_cast<AssistantChatPanel*>(weak.get());
            if (!panel)
                return;
            panel->on_models_loaded(models, error);
        });
    });
}

void AssistantChatPanel::append_chat_message(ChatMessageRole role, const wxString& text, ChatMessageKind kind)
{
    if (!m_history_list)
        return;
    m_history_list->append_message(role, text, kind);
}

void AssistantChatPanel::append_chat(const wxString& role, const wxString& text)
{
    ChatMessageRole mapped = ChatMessageRole::Assistant;
    if (role == _L("You"))
        mapped = ChatMessageRole::User;
    else if (role == _L("System"))
        mapped = ChatMessageRole::System;
    append_chat_message(mapped, text, ChatMessageKind::Normal);
}

MakerWorldFlowUiCallbacks AssistantChatPanel::makerworld_flow_callbacks()
{
    MakerWorldFlowUiCallbacks cb;
    wxWeakRef<AssistantChatPanel> weak(this);
    cb.append_chat = [weak](const wxString& msg) {
        if (auto* panel = weak.get()) {
            panel->append_chat(_L("Assistant"), msg);
            panel->m_messages.push_back({"assistant", msg.utf8_string()});
            panel->trim_message_history();
        }
    };
    cb.set_busy = [weak](bool busy, const wxString& status) {
        if (auto* panel = weak.get()) {
            panel->set_busy(busy);
            if (!status.IsEmpty())
                panel->set_status_text(status);
        }
    };
    cb.on_flow_finished = [weak]() {
        post_to_ui([weak]() {
            if (auto* panel = weak.get()) {
                const wxString last = panel->m_history_list ? panel->m_history_list->last_assistant_text()
                                                            : wxString{};
                panel->set_status_text(completion_status_for_reply(last, panel->m_turn_apply));
            }
        });
    };
    return cb;
}

AIPipeline::PrintJobUiCallbacks AssistantChatPanel::orchestrator_ui_callbacks()
{
    AIPipeline::PrintJobUiCallbacks ui;
    wxWeakRef<AssistantChatPanel> weak(this);
    // Orchestrator progress lines render as muted "progress" bubbles instead of
    // full-width assistant messages; they still enter the LLM history so the
    // model keeps context about the pipeline.
    ui.append_chat = [weak](const wxString& msg) {
        if (auto* panel = weak.get()) {
            panel->append_chat_message(ChatMessageRole::Assistant, msg, ChatMessageKind::Progress);
            panel->m_messages.push_back({"assistant", msg.utf8_string()});
            panel->trim_message_history();
        }
    };
    // Clarifying questions need a reply — render them as emphasized bubbles.
    ui.append_question = [weak](const wxString& msg) {
        if (auto* panel = weak.get()) {
            panel->append_chat_message(ChatMessageRole::Assistant, msg, ChatMessageKind::Question);
            panel->m_messages.push_back({"assistant", msg.utf8_string()});
            panel->trim_message_history();
        }
    };
    // Terminal failures get the warning-tinted error bubble.
    ui.append_error = [weak](const wxString& msg) {
        if (auto* panel = weak.get()) {
            panel->append_chat_message(ChatMessageRole::Assistant, msg, ChatMessageKind::Error);
            panel->m_messages.push_back({"assistant", msg.utf8_string()});
            panel->trim_message_history();
        }
    };
    ui.set_busy = [weak](bool busy, const wxString& status) {
        if (auto* panel = weak.get()) {
            panel->set_busy(busy);
            if (!status.IsEmpty())
                panel->set_status_text(status);
        }
    };
    ui.on_step = [weak](AIPipeline::PrintJobState state, const wxString& detail) {
        if (auto* panel = weak.get())
            panel->on_pipeline_step(state, detail);
    };
    ui.on_finished = [weak]() {
        post_to_ui([weak]() {
            if (auto* panel = weak.get()) {
                // Belt-and-braces: the job is over, so no indicator may survive
                // even if a set_busy(false) was missed on some path.
                panel->commit_thinking_block();
                panel->hide_pipeline_progress();
                const wxString last = panel->m_history_list ? panel->m_history_list->last_assistant_text()
                                                            : wxString{};
                panel->set_status_text(completion_status_for_reply(last, panel->m_turn_apply));
            }
        });
    };
    return ui;
}

void AssistantChatPanel::on_pipeline_step(AIPipeline::PrintJobState state, const wxString& detail)
{
    using AIPipeline::PrintJobState;

    struct StepInfo { int index; const char* en; };
    // 6 visible pipeline steps: search -> import -> analyze -> configure -> slice -> ready.
    StepInfo info{0, ""};
    switch (state) {
    case PrintJobState::Searching:
    case PrintJobState::CandidateSelect:  info = {1, "Search"};       break;
    case PrintJobState::Importing:        info = {2, "Import"};   break;
    case PrintJobState::MeshHealth:
    case PrintJobState::Repairing:
    case PrintJobState::GeometryAnalysis: info = {3, "Analyze"};       break;
    case PrintJobState::AutoConfig:       info = {4, "Configure"};       break;
    case PrintJobState::Slicing:
    case PrintJobState::Estimating:       info = {5, "Slice"};   break;
    case PrintJobState::ReadyToPrint:     info = {6, "Ready"};  break;
    default:
        // Idle / intent / clarify / terminal states: no strip.
        hide_pipeline_progress();
        return;
    }

    if (!m_pipeline_panel || !m_pipeline_step_label || !m_pipeline_gauge)
        return;

    constexpr int total = 6;
    wxString label = wxString::Format("%d/%d  %s", info.index, total, AiLocale::text(info.en));
    if (!detail.IsEmpty())
        label += wxT(" — ") + detail;
    m_pipeline_step_label->SetLabel(label);
    m_pipeline_step_label->SetToolTip(label);
    m_pipeline_gauge->SetProgress(info.index * 100 / total);

    if (!m_pipeline_panel->IsShown()) {
        m_pipeline_panel->Show();
        if (m_body)
            m_body->Layout();
    } else {
        m_pipeline_panel->Layout();
    }
}

void AssistantChatPanel::hide_pipeline_progress()
{
    if (!m_pipeline_panel || !m_pipeline_panel->IsShown())
        return;
    m_pipeline_panel->Hide();
    if (m_body)
        m_body->Layout();
}

bool AssistantChatPanel::start_orchestrator_find_and_print(const std::string& query)
{
    if (!AIPipeline::print_job_orchestrator_enabled() || query.empty())
        return false;
    if (!m_orchestrator)
        m_orchestrator = std::make_unique<AIPipeline::PrintJobOrchestrator>();
    if (m_orchestrator->is_active())
        return false;
    return m_orchestrator->start(query, this, m_turn_apply, orchestrator_ui_callbacks());
}

bool AssistantChatPanel::maybe_start_orchestrator_job(nlohmann::json& root, const std::string& user_req)
{
    if (!AIPipeline::print_job_orchestrator_enabled())
        return false;
    if (!root.contains("actions") || !root["actions"].is_array())
        return false;

    bool           started = false;
    nlohmann::json kept    = nlohmann::json::array();
    for (auto& action : root["actions"]) {
        const bool is_find_and_print =
            !started && action.is_object() && action.value("type", std::string{}) == "makerworld_find_and_print";
        if (!is_find_and_print) {
            kept.push_back(action);
            continue;
        }

        if (!m_orchestrator)
            m_orchestrator = std::make_unique<AIPipeline::PrintJobOrchestrator>();
        if (m_orchestrator->is_active()) {
            // A job is already running; leave the action for the legacy path.
            kept.push_back(action);
            continue;
        }

        const std::string query     = action.value("query", std::string{});
        const std::string utterance  = query.empty() ? user_req : query;
        if (m_orchestrator->start(utterance, this, m_turn_apply, orchestrator_ui_callbacks()))
            started = true;
        else
            kept.push_back(action);
    }
    root["actions"] = kept;
    return started;
}

void AssistantChatPanel::set_busy(bool busy)
{
    m_busy = busy;
    if (m_send_btn)
        update_send_button_chrome();
    if (m_reset_btn)
        m_reset_btn->Enable(!busy);
    for (Button* btn : {m_explain_btn, m_change_btn})
        if (btn)
            btn->Enable(!busy);
    if (m_model_combo)
        m_model_combo->Enable(!busy);
    if (m_account_bar)
        m_account_bar->set_busy(busy);
    if (m_input_field)
        m_input_field->Enable(!busy);
    Plater* plater = wxGetApp().plater();
    if (busy) {
        begin_thinking_block();
        // Pending bubble is the in-chat busy indicator; hide the footer line to
        // avoid duplicating "Working…" / "Working on your request…".
        if (m_status_host) {
            m_status_host->Show(false);
            if (m_body)
                m_body->Layout();
        }
        // Single source of busy truth: the pending bubble. The plater toast is
        // only shown when the chat window itself is not visible.
        if (!IsShownOnScreen())
            AssistantProcessingNotice::show_thinking(plater);
        else
            AssistantProcessingNotice::hide(plater);
    } else {
        // Keep the activity lines. Drop only the animated "Working" caption
        // and the token preview, which the final reply replaces.
        commit_thinking_block();
        if (m_status_host) {
            m_status_host->Show(ChatGptAccount::linked());
            if (m_body)
                m_body->Layout();
        }
        AssistantProcessingNotice::hide(plater);
    }
}

AssistantClient::StreamCallback AssistantChatPanel::make_stream_callback(uint64_t gen)
{
    m_stream_buf.clear();
    const auto          alive = m_alive;
    wxWeakRef<wxWindow> weak(this);
    // Called from the client's worker thread per token; marshal to the UI
    // thread and re-validate liveness + request generation before touching UI.
    return [alive, gen, weak](const std::string& chunk) {
        if (!alive->load())
            return;
        post_to_ui([alive, gen, weak, chunk]() {
            if (!alive->load() || wxGetApp().is_closing())
                return;
            auto* panel = dynamic_cast<AssistantChatPanel*>(weak.get());
            if (!panel || panel->m_request_gen != gen)
                return;
            panel->on_stream_chunk(chunk);
        });
    };
}

void AssistantChatPanel::on_stream_chunk(const std::string& chunk)
{
    if (chunk.empty() || !m_history_list)
        return;
    m_stream_buf += chunk;
    const wxString preview = streaming_preview_text(m_stream_buf);
    if (preview.IsEmpty())
        return;
    if (!m_history_list->has_pending())
        begin_thinking_block();
    m_history_list->set_pending_stream_text(preview);
}

bool AssistantChatPanel::current_plate_has_model() const
{
    if (Plater* plater = wxGetApp().plater()) {
        try {
            return !plater->model().objects.empty();
        } catch (...) {
            BOOST_LOG_TRIVIAL(warning) << "Assistant chat: plate-model check failed; assuming empty plate";
        }
    }
    return false;
}

bool AssistantChatPanel::route_orchestrator_reply(const std::string& user_utf8)
{
    // Phase 3: while an orchestrator job is awaiting a clarifying answer, route
    // this turn to it instead of starting a fresh LLM request. The job changes the
    // plate, so not with Explain selected.
    if (m_apply_mode && !m_only_explain_once && AIPipeline::print_job_orchestrator_enabled() && m_orchestrator && m_orchestrator->is_active()
        && m_orchestrator->state() == AIPipeline::PrintJobState::Clarifying) {
        m_orchestrator->on_user_reply(user_utf8);
        return true;
    }
    return false;
}

std::string AssistantChatPanel::build_send_user_message(const wxString& user_text, const std::string& user_utf8)
{
    size_t user_turns = 0;
    for (const auto& m : m_messages)
        if (m.role == "user")
            ++user_turns;

    const bool attach_context =
        (user_turns == 0) || (m_turn_apply ? (user_turns % 2 == 0) : (user_turns % 4 == 0));

    std::string user_msg = user_text.utf8_string();
    if (!m_turn_apply) {
        const bool ko = AiLocale::korean();
        user_msg = ai_catalog_text("Question (explain only — do not change slicer settings):\n") + user_msg;
    }

    if (attach_context) {
        std::string context = (user_turns == 0)
            ? AssistantActionExecutor::build_compact_context_json()
            : AssistantActionExecutor::build_context_json();
        context = AssistantActionExecutor::fit_context_json_to_limit(std::move(context), kMaxContextChars);
        user_msg = std::string("Current slicer context (JSON):\n") + context + "\n\nUser request:\n" + user_msg;
    }
    if (m_turn_apply) {
        try {
            const nlohmann::json digest = AssistantAgentStateService::config_digest(user_utf8);
            user_msg += std::string("\n\nConfig digest (JSON):\n") + digest.dump(2);
        } catch (...) {
            BOOST_LOG_TRIVIAL(warning) << "Assistant chat: config digest failed; sending message without it";
        }
    }
    return user_msg;
}

bool AssistantChatPanel::route_model_link(const wxString& user_text)
{
    // A pasted model link is a request to open it; that needs no AI. The import asks before it downloads.
    // A question about a link, or a link with other wishes, goes to the assistant.
    const std::string text = user_text.utf8_string();
    const std::string url  = first_link(text);
    if (url.empty() || !(is_makerworld_host_url(url) || is_direct_model_url(url)) || (m_orchestrator && m_orchestrator->is_active()))
        return false;
    std::string rest = text;
    boost::erase_first(rest, url);
    boost::trim(rest);
    if (rest.size() > 24 || AssistantModeJudge::judge(rest, /*apply_mode*/ true) == std::optional<bool>(false))
        return false;
    m_input_ctrl->Clear();
    append_chat(_L("You"), user_text);
    remember_turn("user", text);
    m_turn_apply = m_apply_mode;
    if (!m_apply_mode) {
        m_change_request = user_text;
        offer_change(_L("Explain is selected, so the model was not loaded. Choose Change to load it."));
        return true;
    }
    MakerWorldImportFlow::run_import_from_user_text(this, url, /*apply_mode*/ true, makerworld_flow_callbacks());
    return true;
}

void AssistantChatPanel::offer_change(const wxString& why)
{
    const wxString text = std::exchange(m_change_request, wxString());
    if (text.empty() || !m_history_list)
        return;
    append_chat(_L("System"), why.empty() ? _L("Explain is selected, so nothing was changed. Choose Change to have it done.") : why);
    m_history_list->set_quick_replies({_L("Make this change")}, [this, text](const wxString&) {
        set_assistant_mode(true);
        submit_text_and_send(text);
    });
}

bool AssistantChatPanel::route_assist_loop(const std::string& user_utf8, bool plate_has_model)
{
    if (!AssistRouter::should_use_assist_loop(user_utf8, m_turn_apply, plate_has_model))
        return false;
    // The agent builds its own message; keep the plain words for later questions.
    m_messages.push_back({"user", user_utf8});
    trim_message_history();
    start_assist_loop_turn(user_utf8);
    return true;
}

void AssistantChatPanel::dispatch_single_shot_chat(const std::string& user_msg, const std::string& user_utf8)
{
    m_messages.push_back({"user", user_msg});
    trim_message_history();

    set_busy(true);
    const bool ko_fast = AiLocale::korean();
    if (m_turn_apply) {
        append_thinking_line(wxString::FromUTF8(assistant_thinking_goal_intro(user_utf8, ko_fast)));
        append_thinking_line(AiLocale::text("Preparing and applying changes…"));
    } else {
        append_thinking_line(AiLocale::text("Preparing an answer…"));
    }
    const std::string model = normalize_assistant_model_tag(m_model);
    const auto        alive = m_alive;
    const uint64_t    gen   = ++m_request_gen;
    wxWeakRef<wxWindow> weak_panel(this);
    m_client.chat(model, m_messages, [alive, gen, weak_panel](const std::string& text, const std::string& error) {
        post_to_ui([alive, gen, weak_panel, text, error]() {
            if (!alive->load() || wxGetApp().is_closing())
                return;
            auto* panel = dynamic_cast<AssistantChatPanel*>(weak_panel.get());
            if (!panel || panel->m_request_gen != gen)
                return;
            panel->on_chat_response(text, error);
        });
    }, AssistantRequestKind::Chat, make_stream_callback(gen));
}

void AssistantChatPanel::update_send_button_chrome()
{
    if (!m_send_btn)
        return;
    const wxString label = m_busy ? AiLocale::text("Stop") : _L("Send");
    m_send_btn->SetLabel(label);
    wxClientDC dc(m_send_btn);
    dc.SetFont(m_send_btn->GetFont());
    wxSize te;
    dc.GetTextExtent(label, &te.x, &te.y);
    const int w = std::max(te.x + FromDIP(28), FromDIP(64));
    const int h = FromDIP(32);
    m_send_btn->SetMinSize(wxSize(w, h));
    m_send_btn->SetMaxSize(wxSize(w, h));
    if (m_body)
        m_body->Layout();
}

void AssistantChatPanel::cancel_inflight()
{
    ++m_request_gen;
    AssistantClient::cancel_active_requests(AssistantCancelDomain::Chat);
    if (m_assist_controller && m_assist_controller->is_running())
        m_assist_controller->cancel();
    if (m_orchestrator && m_orchestrator->is_active())
        m_orchestrator->cancel();
    hide_pipeline_progress();
    append_thinking_line(AiLocale::text("Stopped here."));
    set_busy(false);
    set_status_text(_L("Cancelled."));
}

void AssistantChatPanel::refresh_voice_button()
{
    if (!m_voice_btn)
        return;
    const bool listening = wxGetApp().assistant_voice_input && wxGetApp().assistant_voice_input->is_listening();
    const wxString label = listening ? AiLocale::text("Listening")
                                     : AiLocale::text("Mic");
    m_voice_btn->SetLabel(label);
    wxClientDC dc(m_voice_btn);
    dc.SetFont(m_voice_btn->GetFont());
    wxSize te;
    dc.GetTextExtent(label, &te.x, &te.y);
    const int w = std::max(te.x + FromDIP(20), FromDIP(52));
    m_voice_btn->SetMinSize(wxSize(w, FromDIP(32)));
    if (m_body)
        m_body->Layout();
}

void AssistantChatPanel::toggle_voice()
{
    auto& app = wxGetApp();
    if (!app.assistant_voice_input)
        app.assistant_voice_input = create_assistant_voice_input();
    if (!app.assistant_voice_input) {
        set_status_text(_L("Voice input is only available on macOS."), /*show_unlinked*/ true);
        return;
    }

    const auto alive = m_alive;
    wxWeakRef<wxWindow> weak(this);
    app.assistant_voice_input->set_on_error([alive, weak](const std::string& err) {
        post_to_ui([alive, weak, err]() {
            if (!alive->load() || wxGetApp().is_closing())
                return;
            auto* panel = dynamic_cast<AssistantChatPanel*>(weak.get());
            if (!panel)
                return;
            panel->set_status_text(wxString::FromUTF8(err), /*show_unlinked*/ true);
            panel->refresh_voice_button();
        });
    });
    app.assistant_voice_input->set_on_final_text([alive, weak](const std::string& text) {
        if (text.empty())
            return;
        post_to_ui([alive, weak, text]() {
            if (!alive->load() || wxGetApp().is_closing())
                return;
            auto* panel = dynamic_cast<AssistantChatPanel*>(weak.get());
            if (!panel)
                return;
            panel->refresh_voice_button();
            panel->set_input_text(wxString::FromUTF8(text));
            panel->set_status_text(_L("Voice text is in the box. Check it, then send."), /*show_unlinked*/ true);
            panel->focus_input();
        });
    });

    if (app.assistant_voice_input->is_listening()) {
        app.assistant_voice_input->stop();
        set_status_text(_L("Processing voice…"), /*show_unlinked*/ true);
    } else {
        app.assistant_voice_input->start();
        if (app.assistant_voice_input->is_listening())
            set_status_text(_L("Listening… Tap Mic again when you are done."), /*show_unlinked*/ true);
    }
    refresh_voice_button();
}

void AssistantChatPanel::on_send(wxCommandEvent&)
{
    if (m_busy) {
        cancel_inflight();
        return;
    }
    const wxString user_text = m_input_ctrl->GetValue().Trim();
    if (user_text.empty())
        return;

    if (route_model_link(user_text))
        return;

    if (!ChatGptAccount::linked()) {
        // Pressing Send again while the browser is open must not cancel the sign-in.
        if (m_account_bar->signing_in())
            return;
        append_chat(_L("System"), AiLocale::text("ChatGPT is not connected yet. Your text stays in the box while the browser opens."));
        m_account_bar->toggle();
        return;
    }
    // Sessions linked before the consent notice existed still need to agree once.
    if (!ensure_ai_privacy_consent(this))
        return;

    save_settings();
    AssistantClient::cancel_active_requests(AssistantCancelDomain::Chat);
    m_input_ctrl->Clear();
    append_chat(_L("You"), user_text);
    m_empty_reply_retries = 0;

    const std::string user_utf8       = user_text.utf8_string();
    const bool        plate_has_model = current_plate_has_model();

    // Ordered routing: the first handler that fully processes the turn wins.
    // One loop, same as Orcacode: the model reads state and calls tools.
    // Keyword gates (find-and-print, MakerWorld bypass) do not run first.
    if (route_orchestrator_reply(user_utf8))
        return;
    (void) plate_has_model;

    // With Change selected, a pure question is only answered. With Explain selected
    // nothing is changed, whatever the request says.
    const AssistantModeJudge::Turn turn = AssistantModeJudge::turn_for(user_utf8, m_apply_mode);
    m_turn_apply     = turn.apply && !m_only_explain_once;
    m_change_request = turn.offer_change && !m_only_explain_once ? user_text : wxString();
    if (m_apply_mode && !m_turn_apply && !m_only_explain_once)
        append_thinking_line(_L("This only needs an answer. Nothing will be changed."));
    if (!m_messages.empty())
        m_messages.front() = {"system", AssistantActionExecutor::build_system_prompt(m_turn_apply)};

    if (!m_available_models.empty())
        m_model = resolve_installed_model(m_available_models, m_model);

    if (route_assist_loop(user_utf8, plate_has_model)) {
        remember_turn("user", user_utf8);
        return;
    }
    dispatch_single_shot_chat(build_send_user_message(user_text, user_utf8), user_utf8);
    remember_turn("user", user_utf8);
}

void AssistantChatPanel::start_assist_loop_turn(const std::string& user_utf8)
{
    set_busy(true);
    const bool ko = AiLocale::korean();
    append_thinking_line(wxString::FromUTF8(assistant_thinking_goal_intro(user_utf8, ko)));

    if (!m_assist_controller)
        m_assist_controller = std::make_unique<AssistantAgentController>(m_client, normalize_assistant_model_tag(m_model));
    else
        m_assist_controller->set_model(normalize_assistant_model_tag(m_model));

    const auto alive = m_alive;
    m_assist_controller->run_goal(
        user_utf8, m_conversation, assistant_execution_policy_for_assist_loop(), this,
        AssistantAgentCallbacks{
            [alive, this](const wxString& line) {
                if (!alive->load())
                    return;
                append_thinking_line(line);
            },
            [alive, this](const AssistantAgentRunResult& result) {
                if (!alive->load())
                    return;
                on_assist_loop_finished(result);
            },
        },
        std::max(assistant_assist_max_steps(), AssistantAgentController::kDefaultMaxSteps));
}

void AssistantChatPanel::on_assist_loop_finished(const AssistantAgentRunResult& result)
{
    if (!m_alive->load() || wxGetApp().is_closing())
        return;

    set_busy(false);

    if (result.error) {
        const wxString text = format_chat_error(result.final_message);
        append_chat_message(ChatMessageRole::Assistant, text, ChatMessageKind::Error);
        set_status_text(text);
        // The saved sign-in may just have been rejected: offer Connect again.
        if (m_account_bar)
            m_account_bar->refresh();
        refresh_connected_ui();
        if (result.settings_changed)
            m_history_list->set_quick_replies({_L("Undo")}, [this](const wxString&) { undo_last_change(); });
        return;
    }

    wxString   display;
    const std::string visible = chat_visible_reply(result.final_message);
    if (!visible.empty())
        display = wxString::FromUTF8(visible);
    else if (display.empty() && result.cancelled)
        display = _L("Cancelled.");
    else if (display.empty() && result.blocked)
        display = _L("Couldn't finish that. Try saying what you want a bit more specifically.");
    else if (display.empty())
        display = _L("OK.");

    m_messages.push_back({"assistant", into_u8(display)});
    trim_message_history();
    remember_turn("assistant", into_u8(display));
    append_chat(_L("Assistant"), display);
    if (result.settings_changed)
        m_history_list->set_quick_replies({_L("Undo")}, [this](const wxString&) { undo_last_change(); });
    set_status_text(result.cancelled ? _L("Cancelled.") : completion_status_for_reply(display, m_turn_apply));
}

void AssistantChatPanel::retry_last_chat_simple()
{
    if (m_busy || m_messages.empty())
        return;

    drop_last_assistant_message(m_messages);

    for (auto it = m_messages.rbegin(); it != m_messages.rend(); ++it) {
        if (it->role != "user")
            continue;
        const std::string marker = "\n\nUser request:\n";
        const auto pos = it->content.rfind(marker);
        if (pos != std::string::npos)
            it->content = it->content.substr(pos + marker.size());
        break;
    }

    set_busy(true);
    set_status_text(_L("Retrying…"));
    append_thinking_line(_L("Retrying…"));

    const std::string model = m_model.empty() ? std::string(kAssistantDefaultModel) : normalize_assistant_model_tag(m_model);
    const auto alive        = m_alive;
    const uint64_t gen      = m_request_gen;
    wxWeakRef<wxWindow> weak_panel(this);
    m_client.chat(model, m_messages, [alive, gen, weak_panel](const std::string& text, const std::string& error) {
        post_to_ui([alive, gen, weak_panel, text, error]() {
            if (!alive->load() || wxGetApp().is_closing())
                return;
            auto* panel = dynamic_cast<AssistantChatPanel*>(weak_panel.get());
            if (!panel || panel->m_request_gen != gen)
                return;
            panel->on_chat_response(text, error);
        });
    }, AssistantRequestKind::Chat, make_stream_callback(gen));
}

void AssistantChatPanel::on_models_loaded(const std::vector<std::string>& models, const std::string& error)
{
    if (!error.empty()) {
        if (!ChatGptAccount::linked()) {
            // The saved sign-in was rejected and cleared: show Connect again
            // instead of retrying with a dead token.
            if (m_account_bar)
                m_account_bar->refresh();
            refresh_connected_ui();
            update_system_welcome_in_chat();
            set_status_text(format_chat_error(error), /*show_unlinked*/ true);
            return;
        }
        ++m_model_poll_failures;
        set_status_text(format_chat_error(error));
        if (m_model_poll_failures < kMaxModelPollFailures)
            schedule_model_poll(5000);
        return;
    }

    m_model_poll_failures = 0;
    m_available_models    = models;
    m_model = resolve_installed_model(models, m_model);
    if (m_assist_controller)
        m_assist_controller->set_model(normalize_assistant_model_tag(m_model));
    update_model_label_ui();
    save_settings();
    ensure_default_model_ready(models);
    set_status_text(wxString::Format(AiLocale::text("Ready — %u model(s)"), unsigned(models.size())));
}

void AssistantChatPanel::ensure_default_model_ready(const std::vector<std::string>&)
{
    m_pull_in_progress = false;
}

void AssistantChatPanel::on_chat_response(const std::string& assistant_text, const std::string& error)
{
    try {
        on_chat_response_impl(assistant_text, error);
    } catch (const std::exception& e) {
        BOOST_LOG_TRIVIAL(error) << "Assistant reply handling threw: " << e.what();
        if (!m_alive->load() || wxGetApp().is_closing())
            return;
        set_busy(false);
        const wxString msg = AiLocale::text("Couldn't process the AI reply. Try sending again.");
        append_chat(_L("System"), msg);
        set_status_text(msg);
    }
}

void AssistantChatPanel::on_chat_response_impl(const std::string& assistant_text, const std::string& error)
{
    if (!m_alive->load() || wxGetApp().is_closing())
        return;

    set_busy(false);

    const bool empty_reply_error = !error.empty() &&
        (error.find("Empty Ollama reply") != std::string::npos || error.find("Empty HTTP body") != std::string::npos);

    if (!error.empty()) {
        if (error.find("HTTP 404") != std::string::npos && m_empty_reply_retries < 1) {
            ++m_empty_reply_retries;
            refresh_models();
            retry_last_chat_simple();
            return;
        }
        if (empty_reply_error && m_empty_reply_retries < 2) {
            ++m_empty_reply_retries;
            retry_last_chat_simple();
            return;
        }
        append_chat_message(ChatMessageRole::Assistant, format_chat_error(error), ChatMessageKind::Error);
        // The saved sign-in may just have been rejected: offer Connect again.
        if (m_account_bar)
            m_account_bar->refresh();
        refresh_connected_ui();
        set_status_text(format_chat_error(error));
        return;
    }

    {
        std::string trimmed = assistant_text;
        boost::trim(trimmed);
        if (trimmed.empty()) {
            if (m_empty_reply_retries < 2) {
                ++m_empty_reply_retries;
                retry_last_chat_simple();
                return;
            }
            const wxString msg = format_chat_error("Empty assistant response");
            append_chat(_L("Assistant"), msg);
            set_status_text(msg);
            return;
        }
    }

    m_empty_reply_retries = 0;

    wxString display;
    try {
        nlohmann::json root;
        if (!m_turn_apply) {
            try {
                root = AssistantActionPipeline::extract_from_assistant_text(assistant_text);
            } catch (...) {
                display = wxString::FromUTF8(assistant_text);
                push_assistant_history_stub(m_messages, assistant_text);
                trim_message_history();
                remember_turn("assistant", assistant_text);
                append_chat(_L("Assistant"), display);
                set_status_text(completion_status_for_reply(display, m_turn_apply));
                offer_change();
                return;
            }
        } else {
            root = AssistantActionPipeline::extract_from_assistant_text(assistant_text);
        }
        const std::string user_req = last_user_request_text(m_messages);
        if (m_turn_apply)
            BambuSmartPrint::PrintGoalSession::instance().merge_goal(
                BambuSmartPrint::PrintPlanner::parse_goal(user_req));
        AssistantPipelineOptions opt;
        opt.apply_mode          = m_turn_apply;
        opt.include_makerworld  = true;
        opt.question_mode_strip = !m_turn_apply;
        opt.user_request        = user_req;
        const AssistantPipelineResult piped = AssistantActionPipeline::process_actions(root, opt);
        const AssistantActionSanitizeResult& sanitized = piped.sanitized;
        if (!m_turn_apply)
            AssistantActionPipeline::strip_actions_for_question_history(root);

        if (!m_turn_apply && root.contains("recovered")) {
            // Not a JSON reply but an explanation that lists settings: show it as written.
            display = wxString::FromUTF8(assistant_text);
        } else if (root.contains("message") && root["message"].is_string()) {
            display = wxString::FromUTF8(root["message"].get<std::string>());
        } else {
            display = _L("OK.");
        }
        m_messages.push_back({"assistant", assistant_history_content(assistant_text, m_turn_apply)});
        trim_message_history();

        // Phase 3 (flag-gated): a full "find and print" intent is driven end-to-end
        // by the PrintJobOrchestrator. Consumed actions are removed from `root`.
        if (maybe_start_orchestrator_job(root, user_req)) {
            if (!root.contains("actions") || !root["actions"].is_array() || root["actions"].empty()) {
                append_chat(_L("Assistant"), display);
                return;
            }
        }

        const auto mw_callbacks         = makerworld_flow_callbacks();
        const bool makerworld_handled = process_makerworld_actions(root, this, m_turn_apply, user_req, mw_callbacks);

        if (makerworld_handled
            && (!root.contains("actions") || !root["actions"].is_array() || root["actions"].empty())) {
            append_chat(_L("Assistant"), display);
            if (!m_busy)
                set_status_text(completion_status_for_reply(display, m_turn_apply));
            return;
        }

        if (m_turn_apply) {
            const AssistantExecutionPolicy policy = assistant_execution_policy_for_assist_mode();
            nlohmann::json              exec_root = root;
            if (sanitized.blocked_count > 0
                && (!exec_root.contains("actions") || !exec_root["actions"].is_array()
                    || exec_root["actions"].empty())) {
                nlohmann::json recovery =
                    AssistantActionPipeline::build_recovery_root(assistant_text, user_req, true);
                if (recovery.contains("actions") && recovery["actions"].is_array()
                    && !recovery["actions"].empty()) {
                    exec_root = std::move(recovery);
                    AssistantActionPipeline::process_actions(exec_root, opt);
                }
            }

            const AssistantWorkflowRun workflow =
                AssistantActionWorkflow::execute_with_policy(exec_root, this, policy);

            const wxString summary = summarize_applied_changes(user_req, workflow.results);

            if (workflow.cancelled) {
                if (!summary.IsEmpty())
                    display = summary;
                display += "\n\n" + cancelled_no_changes_msg();
            } else if (workflow.preview_only) {
                if (!summary.IsEmpty())
                    display = summary;
                display += "\n\n" + preview_only_msg();
            } else if (workflow_had_effective_change(workflow.results)) {
                display = summary;
            } else if (!workflow.results.empty()) {
                display = summary;
            } else if (exec_root.contains("actions") && exec_root["actions"].is_array()
                       && !exec_root["actions"].empty()) {
                display = nothing_applied_msg(current_plate_has_model());
            } else if (sanitized.blocked_count > 0) {
                display = change_not_applied_msg(current_plate_has_model());
            }
        } else if (root.contains("actions") && root["actions"].is_array() && !root["actions"].empty()) {
            display += "\n\n" + question_mode_actions_skipped_msg();
        }
    } catch (const std::exception& e) {
        display = format_assistant_failure(e.what(), assistant_text, m_turn_apply);
        push_assistant_history_stub(m_messages, parse_failure_history_stub(e.what()));
    }

    trim_message_history();
    remember_turn("assistant", into_u8(display));
    append_chat(_L("Assistant"), display);
    set_status_text(completion_status_for_reply(display, m_turn_apply));
    offer_change();
}

}} // namespace

