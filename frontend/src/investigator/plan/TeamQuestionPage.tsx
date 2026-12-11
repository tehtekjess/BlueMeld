// The investigation plan of a question on the team's plan, in the investigator (SPEC 2.21, 8).
import type { ReactElement } from "react";
import { useParams } from "react-router-dom";
import { InvestigationPlanPage } from "@shared/plan/InvestigationPlanPage";
import { useTeamPlan } from "./useTeamPlan";

export function TeamQuestionPage(): ReactElement {
  const { pqId = "" } = useParams();
  const source = useTeamPlan();
  return <InvestigationPlanPage key={pqId} source={source} pqId={pqId} />;
}
