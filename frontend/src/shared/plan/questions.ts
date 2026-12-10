// The plan's questions, apart from any screen: the order they are worked in, what each sits under, and what an edit of
// one changes (SPEC 2.21).
import { plural } from "../format";
import type { PlanLevel, PlanList, PlanQuestion, PlanQuestionChange, PlanQuestionStatus } from "../types";
import type { MoveBy } from "../ui/MoveButtons";

/** The priorities, the questions worked first first. */
export const LEVELS = ["high", "medium", "low"] as const satisfies readonly PlanLevel[];

const LEVEL_LABEL: Readonly<Record<PlanLevel, string>> = { high: "High", medium: "Medium", low: "Low" };

/** A priority as a person reads it: "High". */
export function levelLabel(level: PlanLevel): string {
  return LEVEL_LABEL[level];
}

const STATUS_LABEL: Readonly<Record<PlanQuestionStatus, string>> = {
  open: "Open",
  answered: "Answered",
  reopened: "Reopened",
};

/** Where a question stands, as a person reads it: "Reopened". */
export function statusLabel(status: PlanQuestionStatus): string {
  return STATUS_LABEL[status];
}

// ---- counting them ------------------------------------------------------------------------------------------

/** How many questions are on the plan, and how many of them are answered. */
export interface QuestionCounts {
  questions: number;
  answered: number;
}

/** The counts of `questions`; those suggested aren't on the plan yet, and one reopened isn't answered. */
export function questionCounts(questions: readonly PlanQuestion[]): QuestionCounts {
  const current = questions.filter((q) => q.state === "current");
  return { questions: current.length, answered: current.filter((q) => q.status === "answered").length };
}

/** "1 of 3 questions answered"; empty while there are none. */
export function answeredWords({ questions, answered }: QuestionCounts): string {
  return questions === 0 ? "" : `${answered} of ${plural(questions, "question")} answered`;
}

/** What serves a requirement on a plan: the hypotheses that would help answer it, and the questions under those and
 * straight under it. What is only suggested doesn't count. */
export interface Serving extends QuestionCounts {
  hypotheses: number;
}

/** What serves the requirement `id` on this plan. */
export function servingRequirement(list: Pick<PlanList, "hypotheses" | "questions">, id: string): Serving {
  const tied = list.hypotheses.filter((h) => h.state === "current" && h.requirement_ids.includes(id));
  const under = new Set(tied.map((h) => h.id));
  const questions = list.questions.filter(
    (q) => q.requirement?.id === id || (q.hypothesis_id !== null && under.has(q.hypothesis_id)),
  );
  return { hypotheses: tied.length, ...questionCounts(questions) };
}

/** "2 hypotheses" and "1 of 4 questions answered", leaving out what there is none of. */
export function servingWords(s: Serving): string[] {
  const hypotheses = s.hypotheses ? plural(s.hypotheses, "hypothesis", "hypotheses") : "";
  return [hypotheses, answeredWords(s)].filter(Boolean);
}

/** The questions on the plan that sit under a hypothesis, and the suggestions that would put one there: new ones, and
 * changes that would move one to it. */
export function underHypothesis(questions: readonly PlanQuestion[], id: string): { current: number; waiting: number } {
  const here = questions.filter((q) => q.hypothesis_id === id);
  const current = here.filter((q) => q.state === "current").length;
  const moving = questions.filter((q) => q.hypothesis_id !== id && q.change?.hypothesis_id === id).length;
  return { current, waiting: here.length - current + moving };
}

// ---- the order they are worked in ---------------------------------------------------------------------------

/** Where a move up or down takes the question at `at`: past the one beside it at its priority, or into the next
 * priority from the edge of its own. Undefined at the very top and the very bottom. */
function moveTarget(order: readonly PlanQuestion[], at: number, by: MoveBy): "past" | PlanLevel | undefined {
  const q = order[at];
  if (q === undefined) return undefined;
  if (order[at + by]?.level === q.level) return "past";
  return LEVELS[LEVELS.indexOf(q.level) + by];
}

/** The questions on the plan, in the order they are worked. */
function inOrder(questions: readonly PlanQuestion[]): PlanQuestion[] {
  return questions.filter((q) => q.state === "current");
}

/** Whether a question can move up (-1) or down (1). */
export function canMove(questions: readonly PlanQuestion[], id: string, by: MoveBy): boolean {
  const order = inOrder(questions);
  const at = order.findIndex((q) => q.id === id);
  return moveTarget(order, at, by) !== undefined;
}

/** The plan's questions once one has moved a place. Past the edge of its priority it takes the next one and keeps its
 * place in the list, so the first Medium question moved up becomes the last High one. */
export function movedQuestions(questions: readonly PlanQuestion[], id: string, by: MoveBy): PlanQuestion[] {
  const order = inOrder(questions);
  const at = order.findIndex((q) => q.id === id);
  const target = moveTarget(order, at, by);
  const q = order[at];
  const beside = order[at + by];
  if (q !== undefined && target === "past" && beside !== undefined) {
    order[at] = beside;
    order[at + by] = q;
  } else if (q !== undefined && target !== undefined && target !== "past") {
    order[at] = { ...q, level: target };
  }
  return [...order, ...questions.filter((x) => x.state !== "current")];
}

// ---- adding one, and changing one ---------------------------------------------------------------------------

/** What a question sits under. */
export interface Under {
  kind: "hypothesis" | "requirement";
  id: string;
}

/** What a question sits under, or a change to it would move it under; null for a change that doesn't move it. */
export function underOf(q: { hypothesis_id: string | null; requirement_id: string | null }): Under | null {
  if (q.hypothesis_id !== null) return { kind: "hypothesis", id: q.hypothesis_id };
  return q.requirement_id === null ? null : { kind: "requirement", id: q.requirement_id };
}

/** What a question sits under now. */
export function underNow(q: PlanQuestion): Under | null {
  return underOf({ hypothesis_id: q.hypothesis_id, requirement_id: q.requirement?.id ?? null });
}

/** The field that names what a question sits under, as it is sent. */
export type SentUnder = { hypothesis_id: string } | { requirement_id: string };

export function sentUnder(u: Under): SentUnder {
  return u.kind === "hypothesis" ? { hypothesis_id: u.id } : { requirement_id: u.id };
}

/** What a question is written with. */
export interface QuestionDraft {
  text: string;
  /** None until one is chosen. */
  under: Under | null;
  level: PlanLevel;
}

/** A new question, as it is sent. */
export type NewQuestion = { text: string; level: PlanLevel } & SentUnder;

/** What an edit sends: the fields it changes. */
export interface QuestionPatch {
  text?: string;
  hypothesis_id?: string;
  requirement_id?: string;
}

/** What an editor opens on: the question, with the reader's own waiting change made. */
export function questionDraft(q: PlanQuestion, own: PlanQuestionChange | null): QuestionDraft {
  return { text: own?.text ?? q.text, under: (own && underOf(own)) ?? underNow(q), level: q.level };
}

/** The fields of `draft` that differ from `from`, with no space around the words. */
export function changedQuestion(from: QuestionDraft, draft: QuestionDraft): QuestionPatch {
  const text = draft.text.trim();
  const moved = draft.under !== null && draft.under.id !== from.under?.id;
  return { ...(text !== from.text && { text }), ...(moved && draft.under && sentUnder(draft.under)) };
}

/** What a suggested change would set to something else: null for what it leaves as it is. */
export interface QuestionChangeShown {
  text: string | null;
  under: Under | null;
  /** It would change nothing: the question says this already. */
  nothing: boolean;
}

/** A suggested change against the question as it is now, which may have been edited since it was suggested. */
export function questionChangeShown(q: PlanQuestion, c: PlanQuestionChange): QuestionChangeShown {
  const text = c.text === q.text ? null : c.text;
  const to = underOf(c);
  const under = to?.id === underNow(q)?.id ? null : to;
  return { text, under, nothing: text === null && under === null };
}

// ---- who may do what ----------------------------------------------------------------------------------------

/** What a row's menu offers on a question. */
export type QuestionAct = "edit" | "answer" | "reopen" | "owner" | "level" | "remove";

/** Who reads the plan, as far as what they may do on it goes. */
export interface Reader {
  id: string;
  decides: boolean;
  orders: boolean;
}

/** Whether the reader may write it again: one on the plan, for someone who decides; a change to it, unless someone
 * else's waits (one waits at a time); or a suggestion of their own. */
function mayEdit(q: PlanQuestion, reader: Reader): boolean {
  if (q.state === "suggested") return !reader.decides && q.by.id === reader.id;
  return reader.decides || q.change === null || q.change.by.id === reader.id;
}

/** What the reader may do with a question, in the order the menu offers it; nothing is offered that the server would
 * refuse them. */
export function questionActs(q: PlanQuestion, reader: Reader): QuestionAct[] {
  const current = q.state === "current";
  const may: Readonly<Record<QuestionAct, boolean>> = {
    edit: mayEdit(q, reader),
    answer: current && reader.decides,
    reopen: current && q.status === "answered",
    owner: current && reader.orders,
    level: current && reader.orders,
    remove: current && reader.decides,
  };
  return (["edit", "answer", "reopen", "owner", "level", "remove"] as const).filter((act) => may[act]);
}
