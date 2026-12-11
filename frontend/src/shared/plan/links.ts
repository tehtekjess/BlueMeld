// The links between a team's questions and the investigations that work them, apart from any screen (SPEC 2.21).
import { plural } from "../format";
import type { PlanInvestigation, PlanList, PlanQuestion, PlanQuestionInvestigation } from "../types";
import type { ChecklistItem } from "../ui/FilterChecklist";
import { tacticGroups } from "./hypotheses";
import { isOpen } from "./questions";

const STATE_LABEL: Readonly<Record<PlanInvestigation["status"], string>> = {
  draft: "Draft",
  open: "Open",
  closed: "Closed",
};

/** Where an investigation stands, as a person reads it: "Closed". */
export function stateLabel(inv: PlanInvestigation): string {
  return STATE_LABEL[inv.status];
}

/** "#2 Suspicious scheduled task on WKS-HR-02". */
export function investigationName({ number, title }: Pick<PlanInvestigation, "number" | "title">): string {
  return `#${number} ${title}`;
}

/** Where an investigation that works a question stands, and what came of it: "Open · 2 TTP reports". */
export function workWords(inv: PlanQuestionInvestigation): string {
  return [stateLabel(inv), inv.ttp_reports ? plural(inv.ttp_reports, "TTP report") : ""].filter(Boolean).join(" · ");
}

/** The investigations that work a question, the ones still being worked first. */
export function workedFirst<T extends PlanInvestigation>(all: readonly T[]): T[] {
  return [...all.filter((inv) => inv.status !== "closed"), ...all.filter((inv) => inv.status === "closed")];
}

/** The investigations to link a question to, as a list to tick: the open ones first, then the drafts and the closed,
 * each under its own heading. */
export function investigationChoices(all: readonly PlanInvestigation[]): ChecklistItem[] {
  return (["open", "draft", "closed"] as const).flatMap((status) =>
    all
      .filter((inv) => inv.status === status)
      .map((inv) => ({ id: inv.id, label: investigationName(inv), group: STATE_LABEL[status] })),
  );
}

/** The headings over the questions that sit under no hypothesis, and over the answered ones. */
const UNDER_REQUIREMENT = "Asked under a requirement";
const ANSWERED = "Answered";

/** A question to choose, under a heading. */
export type QuestionOption = Required<Pick<ChecklistItem, "id" | "label" | "group">>;

/** The questions on the plan to link an investigation to, as a list to tick: the ones still to be answered by tactic,
 * in the matrix's order, then the ones under a requirement, then the answered ones; each in the order it is worked. */
export function questionChoices(list: PlanList): QuestionOption[] {
  const tactics = tacticGroups(list);
  const tacticOf = new Map(tactics.flatMap((t) => t.hypotheses.map((h) => [h.id, t.name])));
  const headingOf = (q: PlanQuestion): string => {
    if (!isOpen(q)) return ANSWERED;
    return tacticOf.get(q.hypothesis_id ?? "") ?? UNDER_REQUIREMENT;
  };
  const headings = [...tactics.map((t) => t.name), UNDER_REQUIREMENT, ANSWERED];
  return list.questions
    .filter((q) => q.state === "current")
    .map((q) => ({ id: q.id, label: q.text, group: headingOf(q) }))
    .sort((a, b) => headings.indexOf(a.group) - headings.indexOf(b.group));
}

/** The same, of the questions still to be answered alone, and one that is chosen already. */
export function openQuestionChoices(list: PlanList, chosen: string): QuestionOption[] {
  return questionChoices(list).filter((c) => c.group !== ANSWERED || c.id === chosen);
}
