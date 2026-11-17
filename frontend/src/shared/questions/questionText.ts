// Words for a question's status and audience.

import type { Question } from "../types";

/** Who a question is for, in words: a person, everyone in the team, or the Intel cell (by its label). */
export function questionFor(q: Question, teamName: string, cellName: string): string {
  if (q.for.kind === "user") return q.for.name || "one person";
  return q.for.kind === "intel" ? `everyone in the ${cellName}` : `everyone in ${teamName}`;
}

/** Each status's badge text and style. */
export const QUESTION_STATUS: Readonly<Record<Question["status"], { label: string; cls: string }>> = {
  open: { label: "open", cls: "badge-warn" },
  answered: { label: "answered", cls: "badge-ok" },
  cant: { label: "can't answer", cls: "" },
};
