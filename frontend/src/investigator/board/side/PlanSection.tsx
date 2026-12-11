// The Summary tab's questions on the team's plan that the investigation serves.
import type { ReactElement } from "react";
import { BoardPlan } from "@shared/plan/BoardPlan";
import { useBoardPlan } from "@shared/plan/linkData";
import { PLAN_SECTION_ID } from "@shared/plan/planSection";
import { Section } from "@shared/ui/Section";
import { planPath, teamPlan } from "../../data";
import { useBoardCtx } from "../ctx";

export function PlanSection(): ReactElement {
  const b = useBoardCtx();
  const source = teamPlan(b.wsId, b.board.workspace?.name ?? "");
  const plan = useBoardPlan(source.planKey, b.invId);
  return (
    <BoardPlan
      inv={b.board.investigation}
      plan={plan}
      source={source}
      planPath={planPath(b.wsId)}
      locked={!b.perms.can_link}
    >
      {({ count, action, body }) => (
        <Section id={PLAN_SECTION_ID} title="Plan" count={count} actions={action}>
          {body}
        </Section>
      )}
    </BoardPlan>
  );
}
