import type { ReactElement } from "react";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { api } from "./api";
import { TEAM_PALETTE } from "./palettes";
import { cx } from "./ui/cx";
import type { Team } from "./types";

/** The colour for a team's colour slot (slots past the palette wrap around). */
export const teamColor = (slot: number | null | undefined): string | undefined =>
  TEAM_PALETTE[(slot ?? 0) % TEAM_PALETTE.length];

/** Teams change rarely: a list this fresh is not refetched. */
const TEAMS_STALE_MS = 300_000;

/** Every team the viewer may see, with its report code and colour. */
export function useTeams(): UseQueryResult<Team[]> {
  return useQuery({ queryKey: ["teams"], queryFn: () => api.get<Team[]>("/teams"), staleTime: TEAMS_STALE_MS });
}

/** The team (workspace) with this id, once the teams have loaded. */
export function useTeam(workspaceId: string | null | undefined): Team | undefined {
  const { data } = useTeams();
  return workspaceId ? data?.find((t) => t.id === workspaceId) : undefined;
}

/** The team that filed a report, as a solid pill in the team's colour: Management reads the team
 * before the key ("Blue team 1 · BLUE1-T3"). Falls back to a plain name while teams load. */
export function TeamBadge({
  workspaceId,
  team,
  name,
  size = "sm",
  className,
}: {
  workspaceId?: string | null;
  team?: Team;
  name?: string | null;
  size?: "sm" | "md";
  className?: string;
}): ReactElement | null {
  const found = useTeam(team ? null : workspaceId);
  const t = team ?? found;
  if (!t) return name ? <span className={cx("team-badge plain", size === "md" && "md", className)}>{name}</span> : null;
  return (
    <span
      className={cx("team-badge", size === "md" && "md", className)}
      style={{ background: teamColor(t.color) }}
      title={`${t.name}: team code ${t.code}, on every report key (${t.code}-T1, ${t.code}-T2, …)`}
    >
      {t.name}
    </span>
  );
}
