// The team's plan in the investigator (SPEC 2.21, 8): its working theory, what Management needs to know, what it knows,
// and its hypotheses and questions.
import type { ReactElement } from "react";
import { useParams } from "react-router-dom";
import { useLabels, useMe } from "@shared/auth";
import { AddToPlan } from "@shared/plan/AddToPlan";
import type { PlanSource } from "@shared/plan/listData";
import { TeamPlan } from "@shared/plan/TeamPlan";
import { YourQuestions } from "@shared/plan/YourQuestions";
import { qk } from "../data";

export function TeamPlanPage(): ReactElement {
  const { wsId = "" } = useParams();
  const labels = useLabels();
  const name = useMe().workspaces.find((w) => w.id === wsId)?.name ?? labels.workspace;
  const source: PlanSource = { planKey: qk.plan(wsId), listKey: qk.requirements, team: { id: wsId, name } };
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
