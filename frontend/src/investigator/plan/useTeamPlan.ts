import { useParams } from "react-router-dom";
import { useLabels, useMe } from "@shared/auth";
import type { PlanSource } from "@shared/plan/listData";
import { qk } from "../data";

/** The plan of the team whose workspace is open. */
export function useTeamPlan(): PlanSource {
  const { wsId = "" } = useParams();
  const labels = useLabels();
  const name = useMe().workspaces.find((w) => w.id === wsId)?.name ?? labels.workspace;
  return {
    planKey: qk.plan(wsId),
    listKey: qk.requirements,
    team: { id: wsId, name },
    at: `/w/${wsId}/plan`,
  };
}
