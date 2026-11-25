// The team's plan in the investigator (SPEC 2.21, 9): its working theory and what it knows, with what Management
// needs to know beside them. Hypotheses by tactic and questions follow in later steps.
import type { ReactElement } from "react";
import { useParams } from "react-router-dom";
import { useLabels } from "@shared/auth";
import { PlanTop } from "@shared/plan/PlanTop";
import { qk } from "../data";
import { TeamRequirements } from "../space/TeamRequirements";

export function TeamPlanPage(): ReactElement {
  const { wsId = "" } = useParams();
  const labels = useLabels();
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
      <TeamRequirements />
      <PlanTop planKey={qk.plan(wsId)} wsId={wsId} />
    </div>
  );
}
