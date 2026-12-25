#ifndef slic3r_PrintGoalSession_hpp_
#define slic3r_PrintGoalSession_hpp_

#include "PrintPlannerTypes.hpp"

namespace Slic3r {
namespace BambuSmartPrint {

/** Plate-scoped print goal and last plan for incremental replanning. */
class PrintGoalSession
{
public:
    static PrintGoalSession& instance();

    const PrintGoal& goal() const { return m_goal; }
    const PrintPlan& last_plan() const { return m_last_plan; }
    bool             has_last_plan() const { return m_has_last_plan; }

    void set_goal(const PrintGoal& goal);
    void merge_goal(const PrintGoal& delta);
    /** Unified entry: parse user text then merge into the session goal. */
    void merge_user_text(const std::string& user_text);
    void set_last_plan(const PrintPlan& plan);
    void clear();
    /** Forget the plan but keep the goal (the plate is empty or was replaced). */
    void clear_plan();

    /** Is the last plan about something else than this plate, model, printer and settings? */
    bool needs_replan(const PlateContext& ctx) const;

private:
    PrintGoalSession() = default;

    PrintGoal m_goal;
    PrintPlan m_last_plan;
    bool      m_has_last_plan{ false };
};

} // namespace BambuSmartPrint
} // namespace Slic3r

#endif
