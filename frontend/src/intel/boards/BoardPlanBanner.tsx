import type { ReactElement } from "react";
import { BoardPlanLine } from "@shared/plan/BoardPlanLine";
import { useBoardPlan } from "@shared/plan/linkData";
import { showPlanSection } from "@shared/plan/planSection";
import { ik } from "../keys";
import { planPath } from "./plan";

export interface BoardPlanBannerProps {
  invId: string;
  wsId: string;
  /** Open the Summary tab, which has all of them. */
  onSummary: () => void;
}

/** The line that names the questions on its team's plan that the board serves; nothing until they have loaded. */
export function BoardPlanBanner({ invId, wsId, onSummary }: BoardPlanBannerProps): ReactElement | null {
  const plan = useBoardPlan(ik.plan(wsId), invId);
  return (
    <BoardPlanLine
      questions={plan.data?.questions ?? []}
      planPath={planPath(wsId)}
      onAll={() => showPlanSection(onSummary)}
    />
  );
}
