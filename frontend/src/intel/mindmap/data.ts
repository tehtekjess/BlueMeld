// The query behind the Intel cell's read-only view of a team's mind map.
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { api } from "@shared/api";
import type { ChartData } from "@shared/types";
import { ik } from "../keys";

/** A team's mind map as the team sees it now (GET /workspaces/{id}/chart). */
export function useTeamChart(wsId: string): UseQueryResult<ChartData> {
  return useQuery({
    queryKey: ik.teamChart(wsId),
    queryFn: () => api.get<ChartData>(`/workspaces/${wsId}/chart`),
  });
}
