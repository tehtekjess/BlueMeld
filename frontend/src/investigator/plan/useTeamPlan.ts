import { useParams } from "react-router-dom";
import { useLabels, useMe } from "@shared/auth";
import type { PlanSource } from "@shared/plan/listData";
import { teamPlan } from "../data";

/** The plan of the team whose workspace is open. */
export function useTeamPlan(): PlanSource {
  const { wsId = "" } = useParams();
  const labels = useLabels();
  return teamPlan(wsId, useMe().workspaces.find((w) => w.id === wsId)?.name ?? labels.workspace);
}
