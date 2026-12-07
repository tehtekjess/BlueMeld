// Where a requirement stands for one team (SPEC 2.21, 8): on its line on the plan, and in its details.
import { statusBadge, statusLabel } from "../requirements/words";
import type { PlanRequirement } from "../types";

/** Whether a requirement is answered for this team: by its own answer, or the incident's current one. */
export function answeredHere(r: PlanRequirement): boolean {
  return !!r.team_answer || r.status === "answered";
}

/** Where a requirement stands for this team, in words and as a badge: answered when the team has its own answer,
 * otherwise as the incident's status says ("Needs a fresh answer" for one opened again after an answer). */
export function standingHere(r: PlanRequirement): { label: string; badge: string } {
  if (r.team_answer) return { label: "Answered", badge: statusBadge("answered") };
  return { label: statusLabel(r), badge: statusBadge(r.status) };
}

/** Whose answer that standing rests on, said after the badge: the team's own, else the incident's; none while open. */
export function standingWhose(r: PlanRequirement, teamName: string): string {
  if (r.team_answer) return `for ${teamName}`;
  return r.status === "answered" ? "for the incident" : "";
}
