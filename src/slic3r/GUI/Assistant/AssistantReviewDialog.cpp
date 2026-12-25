#include "AssistantReviewDialog.hpp"

#include "../BambuSmartPrint/BambuSmartPrintUi.hpp"
#include "../GUI_App.hpp"
#include "../I18N.hpp"
#include "../Widgets/Button.hpp"

#include <wx/sizer.h>
#include <wx/statline.h>
#include <wx/stattext.h>

namespace Slic3r { namespace GUI {

using namespace SlicePilotUi;

AssistantReviewDialog::AssistantReviewDialog(wxWindow* parent, const AssistantReviewContent& content)
    : DPIDialog(parent, wxID_ANY, _L("AI Assistant"), wxDefaultPosition, wxDefaultSize,
                wxDEFAULT_DIALOG_STYLE | wxRESIZE_BORDER)
{
    apply_dialog_chrome(this);

    auto* root = new wxBoxSizer(wxVERTICAL);
    root->Add(create_header(this, _L("Apply these changes?"), content.message.BeforeFirst('\n'), true), 0, wxEXPAND);

    wxBoxSizer* body   = nullptr;
    auto*       scroll = create_scroll_body(this, &body);
    const int   pad    = FromDIP(12);

    const auto add_list = [&](const wxString& title, const std::vector<wxString>& lines, bool muted) {
        if (lines.empty())
            return;
        wxBoxSizer* inner     = nullptr;
        wxPanel*    card_body = nullptr;
        auto*       card      = create_card(scroll, &inner, &card_body, 12);
        add_card_section_title(card_body, inner, title, {});
        for (const wxString& line : lines) {
            auto* row = new wxStaticText(card_body, wxID_ANY, wxString::FromUTF8("• ") + line, wxDefaultPosition, wxDefaultSize,
                                         wxST_NO_AUTORESIZE);
            style_body_text(row, muted);
            wrap_static_text(row, scroll, 480);
            inner->Add(row, 0, wxEXPAND | wxBOTTOM, FromDIP(4));
        }
        body->Add(card, 0, wxEXPAND | wxLEFT | wxRIGHT | wxTOP, pad);
    };

    for (const wxString& line : content.important) {
        wxStaticText* text   = nullptr;
        auto*         banner = create_banner(scroll, &text, BannerKind::Warning);
        text->SetLabel(line);
        wrap_static_text(text, scroll, 460);
        body->Add(banner, 0, wxEXPAND | wxLEFT | wxRIGHT | wxTOP, pad);
    }
    add_list(wxString::Format(_L("Settings to change (%zu)"), content.settings.size()), content.settings, false);
    add_list(_L("Also"), content.other, false);
    add_list(_L("Expected effect"), content.effects, true);
    root->Add(scroll, 1, wxEXPAND);

    wxBoxSizer* btn_row = nullptr;
    auto*       footer  = create_modal_footer(this, &btn_row);
    auto*       btn_no  = new Button(footer, _L("Don't apply"));
    style_dialog_button(btn_no, false);
    size_action_button(footer, btn_no);
    auto* btn_yes = new Button(footer, content.slices ? _L("Apply & slice") : _L("Apply"));
    style_dialog_button(btn_yes, true);
    size_action_button(footer, btn_yes);
    btn_row->AddStretchSpacer();
    btn_row->Add(btn_no, 0, wxRIGHT, FromDIP(8));
    btn_row->Add(btn_yes, 0);
    root->Add(new wxStaticLine(this), 0, wxEXPAND);
    root->Add(footer, 0, wxEXPAND);

    btn_no->Bind(wxEVT_BUTTON, [this](wxCommandEvent&) { EndModal(wxID_CANCEL); });
    btn_yes->Bind(wxEVT_BUTTON, [this](wxCommandEvent&) { EndModal(wxID_OK); });

    SetSizer(root);
    finalize_modal_dialog(this, wxSize(520, 360), wxSize(600, 460), scroll, 200);
    CentreOnParent();
    wxGetApp().UpdateDlgDarkUI(this);
}

void AssistantReviewDialog::on_dpi_changed(const wxRect& /*suggested_rect*/) {}

}} // namespace Slic3r::GUI
