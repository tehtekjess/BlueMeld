import type { ReactElement } from "react";
import { usePlanTop } from "./data";
import type { PlanSource } from "./listData";
import { PlanLists } from "./PlanLists";
import { PlanRequirements } from "./PlanRequirements";
import { PlanTop } from "./PlanTop";

/** A team's plan under its heading: the working theory, what Management needs to know and what the team knows, then
 * its hypotheses and questions (SPEC 2.21). `pollMs`: see `PlanLists`. */
export function TeamPlan({ source, pollMs }: { source: PlanSource; pollMs?: number }): ReactElement {
  const { planKey, team } = source;
  const top = usePlanTop(planKey, team.id);
  return (
    <>
      <PlanTop planKey={planKey} wsId={team.id} between={<PlanRequirements source={source} />} />
      {/* once the top is in place (or has failed), so that the top arriving doesn't push these down the page */}
      {!top.isPending && <PlanLists source={source} pollMs={pollMs} />}
    </>
  );
}
