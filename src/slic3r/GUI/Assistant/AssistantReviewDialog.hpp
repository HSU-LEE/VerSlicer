#ifndef slic3r_AssistantReviewDialog_hpp_
#define slic3r_AssistantReviewDialog_hpp_

#include "../GUI_Utils.hpp"

#include <vector>

namespace Slic3r { namespace GUI {

/** Everything the assistant is about to do in one step, shown before it happens. */
struct AssistantReviewContent
{
    wxString              message;       // what the assistant says about it
    std::vector<wxString> important;     // cannot be missed: deleting, exporting, losing unsaved changes
    std::vector<wxString> settings;      // "Infill: 15% → 30%"
    std::vector<wxString> other;         // moving, copying, slicing
    std::vector<wxString> effects;       // what to expect
    bool                  slices{false}; // the step ends with slicing
};

/** Waits for the user. It never answers by itself. */
class AssistantReviewDialog : public DPIDialog
{
public:
    AssistantReviewDialog(wxWindow* parent, const AssistantReviewContent& content);

    void on_dpi_changed(const wxRect& suggested_rect) override;
};

}} // namespace Slic3r::GUI

#endif
