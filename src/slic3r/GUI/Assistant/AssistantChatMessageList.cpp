#include "AssistantChatMessageList.hpp"

#include "../BambuSmartPrint/BambuSmartPrintUi.hpp"
#include "../Widgets/Button.hpp"
#include "../Widgets/Label.hpp"
#include "../Widgets/StaticBox.hpp"

#include <wx/dcclient.h>
#include <wx/panel.h>
#include <wx/sizer.h>
#include <wx/stattext.h>
#include <wx/timer.h>

#ifdef __WXOSX__
#include <wx/osx/window.h>
#endif

#include <algorithm>

namespace Slic3r { namespace GUI {

namespace {

constexpr size_t kMaxMessages = 200;
constexpr int    kPendingAnimMs = 400;

constexpr int kBubblePadXDp = 12;
constexpr int kBubblePadYDp = 8;
constexpr int kProgressPadYDp = 4;
constexpr int kListPadDp = 8;
// macOS draws the vertical scrollbar over the client edge; reserve even before
// FitInside reports overflow so right-aligned bubbles never clip.
constexpr int kScrollbarReserveDp = 14;
constexpr int kUserRightMarginDp  = 6;

int bubble_pad_y_dp(ChatMessageKind kind)
{
    return kind == ChatMessageKind::Progress ? kProgressPadYDp : kBubblePadYDp;
}

int bubble_border_px(wxWindow* ref)
{
    return std::max(1, ref->FromDIP(1));
}

wxSize measure_wrapped_label(wxStaticText* label, int wrap_px, wxWindow* ref)
{
    // Wrap() does nothing when the width is unchanged, so a label whose text just
    // changed stays on one line. Toggle the width so the new text is wrapped.
    // Do not use GetBestSize() here: on macOS that is NSTextField sizeToFit of the
    // current frame, which locks in a stretched height and becomes a blank tail.
    label->Wrap(wrap_px + 1);
    label->Wrap(wrap_px);
    wxClientDC dc(label);
    dc.SetFont(label->GetFont());
    const wxString wrapped = label->GetLabel();
    wxSize dc_sz = dc.GetMultiLineTextExtent(wrapped);
    if (dc_sz.GetHeight() <= 0)
        dc_sz.SetHeight(dc.GetCharHeight());
    // GetMultiLineTextExtent under-reports wrapped Hangul, and the native field
    // then draws past the bubble into the input row. Size from line count as well.
    const int line_count = std::max(1, 1 + static_cast<int>(std::count(wrapped.begin(), wrapped.end(), '\n')));
    const int from_lines = line_count * (dc.GetCharHeight() + ref->FromDIP(3));
    const int slack = ref->FromDIP(6);
    const int w     = std::min(std::max(dc_sz.GetWidth() + ref->FromDIP(2), ref->FromDIP(8)), wrap_px);
    const int h     = std::max(dc_sz.GetHeight() + slack, from_lines);
    return wxSize(w, h);
}

} // namespace

AssistantChatMessageList::AssistantChatMessageList(wxWindow* parent)
    : wxScrolledWindow(parent, wxID_ANY, wxDefaultPosition, wxDefaultSize, wxVSCROLL | wxBORDER_NONE)
{
    SetBackgroundColour(SlicePilotUi::Theme::background());
    SetScrollRate(0, FromDIP(10));
    m_sizer = new wxBoxSizer(wxVERTICAL);
    auto* outer = new wxBoxSizer(wxVERTICAL);
    // Slack sits above the bubbles, so a short transcript rests on the input
    // instead of leaving a dead zone under the newest line. The spacer's min
    // height is 0, so it does not add scrollable blank once the list is taller
    // than the viewport.
    outer->Add(0, 0, 1);
    outer->Add(m_sizer, 0, wxEXPAND | wxLEFT | wxRIGHT, FromDIP(kListPadDp));
    m_quick_panel = new wxPanel(this, wxID_ANY);
    m_quick_panel->SetBackgroundColour(SlicePilotUi::Theme::background());
    m_quick_panel->SetSizer(new wxBoxSizer(wxVERTICAL));
    m_quick_panel->Hide();
    outer->Add(m_quick_panel, 0, wxEXPAND | wxLEFT | wxRIGHT | wxTOP, FromDIP(kListPadDp));
    outer->AddSpacer(FromDIP(kListPadDp));
    SetSizer(outer);
    // HandleOnSize would replace the virtual size with max(client, sizer min)
    // and, together with scrolling to that height, parks the view in the padding.
    SetAutoLayout(false);
#ifdef __WXOSX__
    // Without this, scrolled bubbles paint over the input row underneath.
    MacClipsToBounds(true);
    MacSetClipChildren();
#endif

    Bind(wxEVT_SIZE, &AssistantChatMessageList::on_size, this);

    m_pending_timer = new wxTimer(this);
    Bind(wxEVT_TIMER, [this](wxTimerEvent&) { on_pending_timer(); });
}

AssistantChatMessageList::~AssistantChatMessageList()
{
    if (m_pending_timer) {
        m_pending_timer->Stop();
        m_pending_timer = nullptr;
    }
}

int AssistantChatMessageList::viewport_content_width() const
{
    int client = GetClientSize().GetWidth();
    if (client < FromDIP(120))
        return FromDIP(320);
    client -= 2 * FromDIP(kListPadDp);
    client -= FromDIP(kScrollbarReserveDp);
    return std::max(FromDIP(120), client);
}

int AssistantChatMessageList::bubble_wrap_width() const
{
    const int content = viewport_content_width();
    return std::max(FromDIP(160), content * 70 / 100 - FromDIP(2 * kBubblePadXDp));
}

int AssistantChatMessageList::max_bubble_width() const
{
    const int wrap    = bubble_wrap_width();
    const int pad_x   = FromDIP(kBubblePadXDp);
    const int border  = bubble_border_px(const_cast<AssistantChatMessageList*>(this));
    return wrap + 2 * pad_x + 2 * border;
}

int AssistantChatMessageList::row_align_flags(ChatMessageRole role, ChatMessageKind kind) const
{
    if (kind == ChatMessageKind::Progress)
        return wxALIGN_CENTER_HORIZONTAL | wxTOP;
    if (role == ChatMessageRole::User)
        return wxALIGN_RIGHT | wxTOP;
    return wxALIGN_LEFT | wxTOP;
}

void AssistantChatMessageList::style_bubble(const Row& row)
{
    using SlicePilotUi::Theme;
    if (!row.bubble || !row.label)
        return;

    wxColour bg     = Theme::surface();
    wxColour border = Theme::border();
    wxColour fg     = Theme::text();
    wxFont   font   = Label::Body_14;

    switch (row.role) {
    case ChatMessageRole::User:
        bg     = Theme::primary_soft();
        border = Theme::primary_soft();
        break;
    case ChatMessageRole::System:
        bg     = Theme::surface_alt();
        border = Theme::surface_alt();
        fg     = Theme::text_muted();
        font   = Label::Body_13;
        break;
    case ChatMessageRole::Assistant:
        break;
    }
    switch (row.kind) {
    case ChatMessageKind::Progress:
        bg     = Theme::background();
        border = Theme::background();
        fg     = Theme::text_muted();
        font   = Label::Body_12;
        break;
    case ChatMessageKind::Question:
        bg     = Theme::surface();
        border = Theme::primary();
        break;
    case ChatMessageKind::Error:
        bg     = Theme::surface();
        border = Theme::warning();
        break;
    case ChatMessageKind::Normal:
        break;
    }

    row.bubble->SetBackgroundColorNormal(bg);
    row.bubble->SetBorderColorNormal(border);
    row.bubble->SetCornerRadius(FromDIP(8));
    row.label->SetBackgroundColour(bg);
    row.label->SetForegroundColour(fg);
    row.label->SetFont(font);
}

AssistantChatMessageList::Row AssistantChatMessageList::make_row(ChatMessageRole role, ChatMessageKind kind,
                                                           const wxString& text, bool pending)
{
    Row row;
    row.role = role;
    row.kind = kind;
    row.text = text;
    row.id   = pending ? -1 : m_next_id++;

    row.row_panel = new wxPanel(this, wxID_ANY);
    row.row_panel->SetBackgroundColour(SlicePilotUi::Theme::background());
    auto* row_sizer = new wxBoxSizer(wxHORIZONTAL);

    row.bubble = new StaticBox(row.row_panel, wxID_ANY);
    row.bubble->SetBorderWidth(std::max(1, FromDIP(1)));
    const int pad_x = FromDIP(kBubblePadXDp);
    const int pad_y = FromDIP(bubble_pad_y_dp(kind));
    row.label = new wxStaticText(row.bubble, wxID_ANY, wxEmptyString, wxDefaultPosition, wxDefaultSize,
                                 wxST_NO_AUTORESIZE);
    auto* bubble_col = new wxBoxSizer(wxVERTICAL);
    bubble_col->AddSpacer(pad_y);
    bubble_col->Add(row.label, 0, wxLEFT | wxRIGHT, pad_x);
    bubble_col->AddSpacer(pad_y);
    row.bubble->SetSizer(bubble_col);

    if (kind == ChatMessageKind::Progress && !pending) {
        row_sizer->AddStretchSpacer(1);
        row_sizer->Add(row.bubble, 0, wxALIGN_CENTER_VERTICAL);
        row_sizer->AddStretchSpacer(1);
    } else if (role == ChatMessageRole::User) {
        row_sizer->AddStretchSpacer(1);
        row_sizer->Add(row.bubble, 0, wxALIGN_CENTER_VERTICAL);
        row_sizer->AddSpacer(FromDIP(kUserRightMarginDp));
    } else {
        row_sizer->AddSpacer(FromDIP(4));
        row_sizer->Add(row.bubble, 0, wxALIGN_CENTER_VERTICAL);
        row_sizer->AddStretchSpacer(1);
    }
    row.row_panel->SetSizer(row_sizer);

    style_bubble(row);
    return row;
}

void AssistantChatMessageList::rewrap_row(Row& row)
{
    if (!row.label || !row.bubble)
        return;
    row.label->SetLabel(row.text);
    const int    wrap    = bubble_wrap_width();
    const wxSize text_sz = measure_wrapped_label(row.label, wrap, this);
    const int    label_w = std::min(text_sz.GetWidth(), wrap);
    const int    label_h = text_sz.GetHeight();
    row.label->SetMinSize(wxSize(label_w, label_h));
    row.label->SetMaxSize(wxSize(wrap, label_h));
    const int pad_x  = FromDIP(kBubblePadXDp);
    const int pad_y  = FromDIP(bubble_pad_y_dp(row.kind));
    const int border = bubble_border_px(this);
    const int bubble_w = std::min(label_w + 2 * pad_x + 2 * border, max_bubble_width());
    const int bubble_h = label_h + 2 * pad_y + 2 * border;
    row.bubble->SetMinSize(wxSize(bubble_w, bubble_h));
    row.bubble->SetMaxSize(wxSize(max_bubble_width(), bubble_h));
    row.row_panel->SetMinSize(wxSize(-1, bubble_h));
    row.row_panel->SetMaxSize(wxSize(-1, bubble_h));
    row.bubble->Layout();
    row.row_panel->Layout();
}

void AssistantChatMessageList::destroy_row(Row& row)
{
    if (row.row_panel) {
        m_sizer->Detach(row.row_panel);
        row.row_panel->Destroy();
    }
    row = Row{};
}

size_t AssistantChatMessageList::insert_pos_before_pending() const
{
    size_t pos = m_sizer->GetItemCount();
    if (m_pending_row && pos > 0)
        --pos;
    return pos;
}

void AssistantChatMessageList::insert_row_before_pending(Row& row, int gap_dp, int align_flags)
{
    m_sizer->Insert(insert_pos_before_pending(), row.row_panel, 0, align_flags, FromDIP(gap_dp));
    rewrap_row(row);
}

void AssistantChatMessageList::maybe_rewrap_for_scrollbar()
{
    const bool needs_sb = GetVirtualSize().GetHeight() > GetClientSize().GetHeight();
    if (needs_sb == m_scrollbar_shown)
        return;
    m_scrollbar_shown = needs_sb;
    rewrap_all();
}

void AssistantChatMessageList::rewrap_all()
{
    for (Row& row : m_rows)
        rewrap_row(row);
    for (Row& row : m_thinking_rows)
        rewrap_row(row);
    if (m_stream_row)
        rewrap_row(*m_stream_row);
    if (m_pending_row)
        rewrap_row(*m_pending_row);
    layout_transcript(false);
}

void AssistantChatMessageList::layout_transcript(bool scroll_to_end)
{
    const int client_w = std::max(GetClientSize().GetWidth(), FromDIP(120));
    const int client_h = std::max(GetClientSize().GetHeight(), 1);
    const wxSize min = GetSizer() ? GetSizer()->CalcMin() : wxSize(client_w, client_h);
    // At least one viewport tall so the top spacer can pin short threads to the
    // input. Taller threads use their real height, with no extra page of blank.
    const int virt_h = std::max(min.y, client_h);
    const int virt_w = std::max(min.x, client_w);
    SetVirtualSize(virt_w, virt_h);
    Layout();
    maybe_rewrap_for_scrollbar();
    if (scroll_to_end)
        scroll_to_bottom();
}

void AssistantChatMessageList::on_size(wxSizeEvent& evt)
{
    const int width = GetClientSize().GetWidth();
    if (width > 0 && width != m_last_wrap_width) {
        m_last_wrap_width = width;
        CallAfter([this]() { rewrap_all(); });
    }
    evt.Skip();
}

void AssistantChatMessageList::scroll_to_bottom()
{
    const int unit = std::max(1, FromDIP(10));
    const int overflow = GetVirtualSize().GetHeight() - GetClientSize().GetHeight();
    if (overflow <= 0) {
        Scroll(0, 0);
        return;
    }
    Scroll(0, (overflow + unit - 1) / unit);
}

void AssistantChatMessageList::drop_oldest_if_needed()
{
    while (m_rows.size() > kMaxMessages) {
        const size_t drop_idx = (!m_rows.empty() && m_rows.front().role == ChatMessageRole::System
                                 && m_rows.size() > 1) ? 1 : 0;
        Row& victim = m_rows[drop_idx];
        destroy_row(victim);
        m_rows.erase(m_rows.begin() + static_cast<long>(drop_idx));
    }
}

void AssistantChatMessageList::set_quick_replies(const std::vector<wxString>& labels, std::function<void(const wxString&)> on_click)
{
    clear_quick_replies();
    if (labels.empty())
        return;
    for (const wxString& label : labels) {
        auto* btn = new Button(m_quick_panel, label);
        SlicePilotUi::style_secondary_button(btn);
        btn->SetStyle(ButtonStyle::Regular, ButtonType::Compact);
        btn->SetFont(Label::Body_13);
        btn->SetPaddingSize(wxSize(FromDIP(10), FromDIP(4)));
        wxClientDC dc(btn);
        dc.SetFont(btn->GetFont());
        btn->SetMinSize(wxSize(dc.GetTextExtent(label).GetWidth() + FromDIP(24), FromDIP(28)));
        btn->Bind(wxEVT_BUTTON, [this, label, on_click](wxCommandEvent&) {
            // The handler may add messages, which removes this very button.
            CallAfter([this, label, on_click]() {
                clear_quick_replies();
                if (on_click)
                    on_click(label);
            });
        });
        m_quick_panel->GetSizer()->Add(btn, 0, wxALIGN_LEFT | wxLEFT | wxBOTTOM, FromDIP(6));
    }
    m_quick_panel->Show();
    m_quick_panel->Layout();
    layout_transcript(true);
}

void AssistantChatMessageList::clear_quick_replies()
{
    if (!m_quick_panel || !m_quick_panel->IsShown())
        return;
    m_quick_panel->GetSizer()->Clear(/*delete_windows*/ true);
    m_quick_panel->Hide();
    layout_transcript(false);
}

int AssistantChatMessageList::append_message(ChatMessageRole role, const wxString& text, ChatMessageKind kind)
{
    if (role != ChatMessageRole::System)
        clear_quick_replies();
    Row row = make_row(role, kind, text, /*pending=*/false);

    int gap_dp = 10;
    if (m_rows.empty()) {
        gap_dp = 0;
    } else {
        const Row& prev          = m_rows.back();
        const bool prev_progress = prev.kind == ChatMessageKind::Progress;
        const bool cur_progress  = kind == ChatMessageKind::Progress;
        if (prev_progress && cur_progress)
            gap_dp = 4;
        else if (prev_progress || cur_progress)
            gap_dp = 6;
        else if (prev.role == role)
            gap_dp = 4;
    }

    size_t insert_pos = m_sizer->GetItemCount();
    if (m_pending_row && insert_pos > 0)
        --insert_pos;
    m_sizer->Insert(insert_pos, row.row_panel, 0, row_align_flags(role, kind), FromDIP(gap_dp));

    m_rows.push_back(row);
    rewrap_row(m_rows.back());
    drop_oldest_if_needed();
    layout_transcript(true);
    return row.id;
}

void AssistantChatMessageList::update_message(int id, const wxString& text)
{
    for (Row& row : m_rows) {
        if (row.id != id)
            continue;
        row.text = text;
        rewrap_row(row);
        layout_transcript(true);
        return;
    }
}

void AssistantChatMessageList::set_first_system_message(const wxString& text)
{
    for (Row& row : m_rows) {
        if (row.role != ChatMessageRole::System)
            continue;
        row.text = text;
        rewrap_row(row);
        layout_transcript(false);
        return;
    }
    Row row = make_row(ChatMessageRole::System, ChatMessageKind::Normal, text, /*pending=*/false);
    m_sizer->Insert(0, row.row_panel, 0, row_align_flags(row.role, row.kind), FromDIP(8));
    m_rows.insert(m_rows.begin(), row);
    rewrap_row(m_rows.front());
    layout_transcript(false);
}

wxString AssistantChatMessageList::last_assistant_text() const
{
    for (auto it = m_rows.rbegin(); it != m_rows.rend(); ++it) {
        if (it->role == ChatMessageRole::Assistant)
            return it->text;
    }
    return {};
}

void AssistantChatMessageList::clear_thinking_rows()
{
    for (Row& row : m_thinking_rows)
        destroy_row(row);
    m_thinking_rows.clear();
    if (m_stream_row) {
        destroy_row(m_stream_storage);
        m_stream_row = nullptr;
    }
}

void AssistantChatMessageList::clear()
{
    clear_quick_replies();
    clear_pending();
    for (Row& row : m_rows)
        destroy_row(row);
    m_rows.clear();
    m_scrollbar_shown = false;
    layout_transcript(false);
    Scroll(0, 0);
}

// --- Pending bubble ------------------------------------------------------

void AssistantChatMessageList::begin_pending(const wxString& caption)
{
    if (m_pending_row) {
        m_pending_caption = caption;
        refresh_pending_caption(true);
        return;
    }
    clear_thinking_rows();
    m_pending_caption = caption;
    m_pending_dots    = 0;

    m_pending_storage = make_row(ChatMessageRole::Assistant, ChatMessageKind::Progress, wxEmptyString,
                                 /*pending=*/true);
    m_pending_row = &m_pending_storage;
    m_sizer->Add(m_pending_storage.row_panel, 0, wxALIGN_LEFT | wxTOP,
                 FromDIP(m_rows.empty() && m_thinking_rows.empty() ? 0 : 6));
    refresh_pending_caption(true);
    if (m_pending_timer)
        m_pending_timer->Start(kPendingAnimMs);
}

void AssistantChatMessageList::append_pending_line(const wxString& line)
{
    if (line.IsEmpty())
        return;
    if (!m_pending_row)
        begin_pending(m_pending_caption);

    Row row = make_row(ChatMessageRole::Assistant, ChatMessageKind::Progress, line, /*pending=*/false);
    m_thinking_rows.push_back(row);
    insert_row_before_pending(m_thinking_rows.back(), 4, wxALIGN_LEFT | wxTOP);
    layout_transcript(true);
}

void AssistantChatMessageList::set_pending_stream_text(const wxString& text)
{
    if (!m_pending_row)
        begin_pending(m_pending_caption);

    if (text.IsEmpty()) {
        if (m_stream_row) {
            destroy_row(m_stream_storage);
            m_stream_row = nullptr;
            layout_transcript(true);
        }
        return;
    }

    if (!m_stream_row) {
        m_stream_storage = make_row(ChatMessageRole::Assistant, ChatMessageKind::Progress, text, /*pending=*/false);
        m_stream_row     = &m_stream_storage;
        insert_row_before_pending(m_stream_storage, 4, wxALIGN_LEFT | wxTOP);
    } else {
        m_stream_storage.text = text;
        rewrap_row(m_stream_storage);
    }
    layout_transcript(true);
}

void AssistantChatMessageList::commit_pending()
{
    if (m_pending_timer)
        m_pending_timer->Stop();
    if (m_stream_row) {
        destroy_row(m_stream_storage);
        m_stream_row = nullptr;
    }
    for (Row& row : m_thinking_rows) {
        row.id = m_next_id++;
        m_rows.push_back(row);
    }
    m_thinking_rows.clear();
    drop_oldest_if_needed();
    if (!m_pending_row) {
        layout_transcript(true);
        return;
    }
    if (m_pending_storage.row_panel) {
        m_sizer->Detach(m_pending_storage.row_panel);
        m_pending_storage.row_panel->Destroy();
    }
    m_pending_storage = Row{};
    m_pending_row     = nullptr;
    layout_transcript(true);
}

void AssistantChatMessageList::clear_pending()
{
    if (m_pending_timer)
        m_pending_timer->Stop();
    clear_thinking_rows();
    if (!m_pending_row)
        return;
    if (m_pending_storage.row_panel) {
        m_sizer->Detach(m_pending_storage.row_panel);
        m_pending_storage.row_panel->Destroy();
    }
    m_pending_storage = Row{};
    m_pending_row     = nullptr;
    layout_transcript(false);
}

void AssistantChatMessageList::on_pending_timer()
{
    if (!m_pending_row) {
        if (m_pending_timer)
            m_pending_timer->Stop();
        return;
    }
    m_pending_dots = (m_pending_dots + 1) % 4;
    refresh_pending_caption(true);
}

void AssistantChatMessageList::refresh_pending_caption(bool scroll_to_end)
{
    if (!m_pending_row)
        return;
    wxString dots;
    for (int i = 0; i < m_pending_dots; ++i)
        dots += wxT(" \u00B7");
    m_pending_row->text = m_pending_caption + dots;
    rewrap_row(*m_pending_row);
    layout_transcript(scroll_to_end);
}

}} // namespace Slic3r::GUI
