import type { ReactElement } from "react";
import { BoardPlanLine } from "@shared/plan/BoardPlanLine";
import { useBoardPlan } from "@shared/plan/linkData";
import { planPath, qk } from "../../data";

export interface BoardPlanBannerProps {
  invId: string;
  wsId: string;
  /** Show the Summary tab's Plan section. */
  onShowPlan: () => void;
}

/** The line that names the questions on the team's plan that the board serves; nothing until they have loaded. */
export function BoardPlanBanner({ invId, wsId, onShowPlan }: BoardPlanBannerProps): ReactElement | null {
  const plan = useBoardPlan(qk.plan(wsId), invId);
  return <BoardPlanLine questions={plan.data?.questions ?? []} planPath={planPath(wsId)} onAll={onShowPlan} />;
}
