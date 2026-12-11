import type { ReactElement } from "react";
import { BoardPlan } from "@shared/plan/BoardPlan";
import { useBoardPlan } from "@shared/plan/linkData";
import { PLAN_SECTION_ID } from "@shared/plan/planSection";
import type { BoardHeader } from "@shared/types";
import { planOf, planPath } from "./plan";

/** The questions on its team's plan that a board serves, which the Intel cell may change. */
export function PlanSection({ h, team }: { h: BoardHeader; team: { id: string; name: string } }): ReactElement {
  const source = planOf(team);
  const plan = useBoardPlan(source.planKey, h.investigation.id);
  return (
    <BoardPlan
      inv={h.investigation}
      plan={plan}
      source={source}
      planPath={planPath(team.id)}
      locked={!h.permissions.can_link}
    >
      {({ count, action, body }) => (
        <section id={PLAN_SECTION_ID}>
          <div className="reader-plan-head">
            <h3 className="rview-h">Plan {count !== undefined && <span className="badge">{count}</span>}</h3>
            {action}
          </div>
          {body}
        </section>
      )}
    </BoardPlan>
  );
}
