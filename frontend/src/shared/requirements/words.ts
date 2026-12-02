import type { Requirement, RequirementStatus } from "@shared/types";

/** The starting points the add dialog offers: what Management usually needs to know first (SPEC 2.19). */
export const STARTERS: readonly { text: string; why: string }[] = [
  {
    text: "Is data leaving the network?",
    why: "Whether to notify the regulator, the customer or the people affected.",
  },
  { text: "Is the actor still active?", why: "Whether containment is working, and when to start recovery." },
  { text: "How did they get in?", why: "Which control to fix first, so they can't come back the same way." },
  { text: "Which accounts and hosts are affected?", why: "Which passwords to reset and which machines to rebuild." },
];

/** The most requirements the list holds, open or answered (SPEC 2.19). */
export const MAX_REQUIREMENTS = 20;
/** Why adding or approving one is disabled while the list is full: said on the page, and the buttons' tooltip. */
export const FULL_NOTE = `The list is full at ${MAX_REQUIREMENTS}. Close a requirement to add or approve another.`;

/** The suggestions waiting that a list shows before Show all. */
export const SUGGESTIONS_SHOWN = 3;

/** The teams with an answer of their own: "Blue team 1 has its own answer", "Blue team 1 and Blue team 2 have their
 * own answers", "3 teams have their own answers" (`teamsWord`: the plural, lower case); null for none. */
export function ownAnswers(teams: readonly { name: string | null }[], teamsWord: string): string | null {
  const [one, two, ...more] = teams.map((t) => t.name ?? "A team");
  if (one === undefined) return null;
  if (two === undefined) return `${one} has its own answer`;
  if (!more.length) return `${one} and ${two} have their own answers`;
  return `${teams.length} ${teamsWord} have their own answers`;
}

/** A requirement the incident has no answer to: "Not answered yet.", or which teams have their own. */
export function noIncidentAnswer(teams: readonly { name: string | null }[], teamsWord: string): string {
  const own = ownAnswers(teams, teamsWord);
  return own ? `No answer for the incident yet · ${own}.` : "Not answered yet.";
}

/** How sure the Intel cell is of an answer. */
export const CONFIDENCES = ["low", "medium", "high"] as const;

/** A confidence as a person reads it: "High confidence". */
export function confidenceLabel(c: string | null): string {
  return c ? `${c.charAt(0).toUpperCase()}${c.slice(1)} confidence` : "";
}

/** Where a requirement stands, in words; an answered one opened again is waiting for a fresh answer. */
export function statusLabel(r: { status: RequirementStatus; answer?: Requirement["answer"] }): string {
  if (r.status === "answered") return "Answered";
  if (r.status === "closed") return "Closed";
  if (r.status === "suggested") return "Waiting for approval";
  return r.answer ? "Needs a fresh answer" : "Open";
}

/** The badge class for a requirement's status. */
export function statusBadge(status: RequirementStatus): string {
  if (status === "answered") return "badge badge-ok";
  if (status === "closed") return "badge";
  if (status === "suggested") return "badge badge-accent";
  return "badge badge-warn";
}
