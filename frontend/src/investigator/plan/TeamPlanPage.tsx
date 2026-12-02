// The team's plan in the investigator (SPEC 2.21, 8): its working theory, what Management needs to know, and what it
// knows. Hypotheses by tactic and questions follow in later steps.
import type { ReactElement } from "react";
import { useParams } from "react-router-dom";
import { useLabels, useMe } from "@shared/auth";
import { PlanRequirements } from "@shared/plan/PlanRequirements";
import { PlanTop } from "@shared/plan/PlanTop";
import { qk } from "../data";

export function TeamPlanPage(): ReactElement {
  const { wsId = "" } = useParams();
  const labels = useLabels();
  const name = useMe().workspaces.find((w) => w.id === wsId)?.name ?? labels.workspace;
  return (
    <div className="page plan-page">
      <div className="page-head">
        <div className="titles">
          <h1>Plan</h1>
          <div className="sub">
            What this {labels.workspace.toLowerCase() || "team"} thinks is happening, and what it knows.
          </div>
        </div>
      </div>
      <PlanTop
        planKey={qk.plan(wsId)}
        wsId={wsId}
        between={<PlanRequirements listKey={qk.requirements} team={{ id: wsId, name }} />}
      />
    </div>
  );
}
