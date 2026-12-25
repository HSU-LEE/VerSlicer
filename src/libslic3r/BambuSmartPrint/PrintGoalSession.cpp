#include "PrintGoalSession.hpp"
#include "PrintGoalParser.hpp"

namespace Slic3r {
namespace BambuSmartPrint {

PrintGoalSession& PrintGoalSession::instance()
{
    static PrintGoalSession s;
    return s;
}

void PrintGoalSession::set_goal(const PrintGoal& goal) { m_goal = goal; }

void PrintGoalSession::merge_goal(const PrintGoal& delta)
{
    m_goal = PrintGoalParser::merge(m_goal, delta);
}

void PrintGoalSession::merge_user_text(const std::string& user_text)
{
    if (user_text.empty())
        return;
    merge_goal(PrintGoalParser::parse(user_text));
}

void PrintGoalSession::set_last_plan(const PrintPlan& plan)
{
    m_last_plan     = plan;
    m_has_last_plan = true;
}

void PrintGoalSession::clear()
{
    m_goal = PrintGoal{};
    clear_plan();
}

void PrintGoalSession::clear_plan()
{
    m_last_plan     = PrintPlan{};
    m_has_last_plan = false;
}

bool PrintGoalSession::needs_replan(const PlateContext& ctx) const
{
    if (!m_has_last_plan)
        return true;
    if (!ctx.has_model)
        return true;
    return m_last_plan.goal.intents != m_goal.intents || m_last_plan.context_key != plate_context_key(ctx);
}

} // namespace BambuSmartPrint
} // namespace Slic3r
