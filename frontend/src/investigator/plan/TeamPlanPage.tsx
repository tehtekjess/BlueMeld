// The team's plan in the investigator (SPEC 2.21, 8): its working theory, what Management needs to know, what it knows,
// and its hypotheses and questions.
import type { ReactElement } from "react";
import { useLabels } from "@shared/auth";
import { AddToPlan } from "@shared/plan/AddToPlan";
import { TeamPlan } from "@shared/plan/TeamPlan";
import { YourQuestions } from "@shared/plan/YourQuestions";
import { useTeamPlan } from "./useTeamPlan";

export function TeamPlanPage(): ReactElement {
  const labels = useLabels();
  const source = useTeamPlan();
  return (
    <div className="page plan-page">
      <div className="page-head">
        <div className="titles">
          <h1>Plan</h1>
          <div className="sub">
            What this {labels.workspace.toLowerCase() || "team"} thinks is happening, and what it knows.
            <YourQuestions source={source} />
          </div>
        </div>
        <AddToPlan source={source} />
      </div>
      <TeamPlan source={source} />
    </div>
  );
}
