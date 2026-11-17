// Filtering the questions tab: by status, by who a question is for, and by what it is about.

import type { ChartData, Question } from "@shared/types";
import type { ChartSelection } from "../chartTypes";

export type StatusFilter = "open" | "answered" | "cant" | "all";
export type ForFilter = "all" | "me" | "team" | "intel";

/** A question's anchor as a key ("investigation:inv_…") and its label, for the "About" choice. */
export type AnchorOption = [key: string, label: string];

/** A question's anchor key: "investigation:inv_…", "observable:…" or "campaign:…". */
export function anchorKey(q: Question): string {
  return `${q.anchor.kind}:${q.anchor.id}`;
}

/** For the viewer: addressed to them, or to the whole team. */
function isForMe(q: Question, userId: string): boolean {
  return q.for.kind === "user" ? q.for.user_id === userId : q.for.kind === "team";
}

function matchesFor(q: Question, forWhom: ForFilter, userId: string): boolean {
  switch (forWhom) {
    case "all":
      return true;
    case "me":
      return isForMe(q, userId);
    case "team":
      return q.for.kind === "team";
    case "intel":
      return q.for.kind === "intel";
  }
}

/** The questions the filters let through; an empty `anchor` means about anything. */
export function filterQuestions(
  questions: readonly Question[],
  filters: { status: StatusFilter; forWhom: ForFilter; anchor: string; userId: string },
): Question[] {
  const { status, forWhom, anchor, userId } = filters;
  return questions
    .filter((q) => status === "all" || q.status === status)
    .filter((q) => matchesFor(q, forWhom, userId))
    .filter((q) => !anchor || anchorKey(q) === anchor);
}

/** How many questions there are in each status. */
export function countByStatus(questions: readonly Question[]): Record<Question["status"], number> {
  const counts = { open: 0, answered: 0, cant: 0 };
  for (const q of questions) counts[q.status]++;
  return counts;
}

/** What a question can be about: open campaigns, then boards, then observables. */
export function anchorOptions(data: ChartData): AnchorOption[] {
  return [
    ...data.campaigns
      .filter((c) => c.status === "open")
      .map((c): AnchorOption => [`campaign:${c.id}`, `Campaign: ${c.name}`]),
    ...data.boards.map((b): AnchorOption => [`investigation:${b.id}`, `#${b.number} ${b.title}`]),
    ...data.observables.map((o): AnchorOption => [`observable:${o.id}`, `${o.type} ${o.value}`]),
  ];
}

/** What to select on the chart for a question's anchor. */
export function anchorSelection(q: Question): ChartSelection {
  if (q.anchor.kind === "investigation") return { kind: "board", id: q.anchor.id };
  if (q.anchor.kind === "observable") return { kind: "observable", id: q.anchor.id };
  return { kind: "group", id: q.anchor.id };
}
