// The plan's questions, apart from any screen: the order they are worked in, what each sits under, and what an edit of
// one changes (SPEC 2.21).
import { plural } from "../format";
import type { PlanLevel, PlanList, PlanQuestion, PlanQuestionChange, PlanQuestionStatus } from "../types";
import { mayWriteAgain } from "./suggestForm";
import type { InvestigationNoun } from "./useInvestigationNoun";

/** The priorities, the questions worked first first. */
export const LEVELS = ["high", "medium", "low"] as const satisfies readonly PlanLevel[];

const LEVEL_LABEL: Readonly<Record<PlanLevel, string>> = { high: "High", medium: "Medium", low: "Low" };

/** A priority as a person reads it: "High". */
export function levelLabel(level: PlanLevel): string {
  return LEVEL_LABEL[level];
}

/** Where a question stands: its status, or that an open one is being worked, when an investigation that works it is open,
 * or one of its technical questions is under way. One reopened stays so however it is worked: that its answer was not
 * one is the more important to know. */
export type QuestionStanding = PlanQuestionStatus | "working";

export function standingOf(q: Pick<PlanQuestion, "status" | "investigations" | "rows_started">): QuestionStanding {
  const worked = q.rows_started > 0 || q.investigations.some((inv) => inv.status === "open");
  return q.status === "open" && worked ? "working" : q.status;
}

const STANDING_LABEL: Readonly<Record<QuestionStanding, string>> = {
  open: "Open",
  working: "In progress",
  answered: "Answered",
  reopened: "Reopened",
};

/** Where a question stands, as a person reads it: "Reopened". */
export function standingLabel(standing: QuestionStanding): string {
  return STANDING_LABEL[standing];
}

/** Whether a question is still to be answered: open, or reopened. */
export function isOpen(q: { status: PlanQuestionStatus }): boolean {
  return q.status !== "answered";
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
  return { questions: current.length, answered: current.filter((q) => !isOpen(q)).length };
}

/** "1 of 3 questions answered"; empty while there are none. */
export function answeredWords({ questions, answered }: QuestionCounts): string {
  return questions === 0 ? "" : `${answered} of ${plural(questions, "question")} answered`;
}

/** How many questions a part of the list has, and how many are answered: "1 of 3 questions answered". Where it shows
 * only `some` of them, how many show, since the answered ones may not. */
export function countsOf(questions: readonly PlanQuestion[], some: boolean): string {
  const counts = questionCounts(questions);
  if (!some) return answeredWords(counts);
  return counts.questions === 0 ? "" : plural(counts.questions, "question");
}

/** What serves a requirement on a plan: the hypotheses that would help answer it, the questions under those and straight
 * under it, and the investigations that work those, each once, with their TTP reports. What is only suggested doesn't
 * count. */
export interface Serving extends QuestionCounts {
  hypotheses: number;
  investigations: number;
  reports: number;
}

/** What serves the requirement `id` on this plan. */
export function servingRequirement(list: Pick<PlanList, "hypotheses" | "questions">, id: string): Serving {
  const tied = list.hypotheses.filter((h) => h.state === "current" && h.requirement_ids.includes(id));
  const under = new Set(tied.map((h) => h.id));
  const questions = list.questions.filter(
    (q) => q.requirement?.id === id || (q.hypothesis_id !== null && under.has(q.hypothesis_id)),
  );
  const reportsOf = new Map(
    questions.flatMap((q) => q.investigations.map((inv) => [inv.id, inv.ttp_reports] as const)),
  );
  return {
    hypotheses: tied.length,
    ...questionCounts(questions),
    investigations: reportsOf.size,
    reports: [...reportsOf.values()].reduce((sum, n) => sum + n, 0),
  };
}

/** "2 hypotheses", "3 questions still open" (or "4 questions answered", once all are), "2 investigations" and "5 TTP
 * reports", leaving out what there is none of. Not how many are answered of how many: beside a requirement that is
 * Answered, that would read as a doubt. `noun` is what the organization calls an investigation. */
export function servingWords(serving: Serving, noun: Pick<InvestigationNoun, "one" | "many">): string[] {
  const { hypotheses, questions, answered, investigations, reports } = serving;
  const open = questions - answered;
  const asked = open > 0 ? `${plural(open, "question")} still open` : `${plural(questions, "question")} answered`;
  return [
    hypotheses && plural(hypotheses, "hypothesis", "hypotheses"),
    questions && asked,
    investigations && plural(investigations, noun.one, noun.many),
    reports && plural(reports, "TTP report"),
  ].filter((words) => typeof words === "string");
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

/** Which way a question moves: one place up or down, or to the top or the bottom of its priority. */
export type MoveTo = "up" | "down" | "top" | "bottom";

/** The questions on the plan at a priority, in their order. */
type AtLevel = readonly PlanQuestion[];

function atLevel(questions: readonly PlanQuestion[], level: PlanLevel): AtLevel {
  return questions.filter((q) => q.state === "current" && q.level === level);
}

/** The priorities a move changes, each with the questions it is left with. */
type Moved = Partial<Record<PlanLevel, AtLevel>>;

/** A question first or last at its priority. */
function movedFar(here: AtLevel, q: PlanQuestion, to: "top" | "bottom"): Moved {
  const rest = here.filter((x) => x !== q);
  return { [q.level]: to === "top" ? [q, ...rest] : [...rest, q] };
}

/** A question in the next priority, up (-1) or down (1): the last there, or the first. Null past the last of them. */
function movedOn(questions: readonly PlanQuestion[], q: PlanQuestion, by: -1 | 1): Moved | null {
  const next = LEVELS[LEVELS.indexOf(q.level) + by];
  if (next === undefined) return null;
  const there = atLevel(questions, next);
  const gone = { ...q, level: next };
  return {
    [q.level]: atLevel(questions, q.level).filter((x) => x !== q),
    [next]: by < 0 ? [...there, gone] : [gone, ...there],
  };
}

/** A question and the one beside it in each other's place. */
function traded(here: AtLevel, q: PlanQuestion, beside: PlanQuestion): Moved {
  const other = new Map([
    [q, beside],
    [beside, q],
  ]);
  return { [q.level]: here.map((x) => other.get(x) ?? x) };
}

/** What a move leaves; null when the question can't make it. It is made among the questions still to be answered, as
 * those answered are folded away: they keep their places and are passed over (SPEC 2.21). */
function moved(questions: readonly PlanQuestion[], id: string, to: MoveTo): Moved | null {
  const q = questions.find((x) => x.id === id && x.state === "current");
  if (q === undefined) return null;
  const here = atLevel(questions, q.level);
  const open = here.filter((x) => x === q || isOpen(x));
  const by = to === "up" || to === "top" ? -1 : 1;
  const beside = open[open.indexOf(q) + by];
  if (to === "top" || to === "bottom") return beside ? movedFar(here, q, to) : null;
  return beside ? traded(here, q, beside) : movedOn(questions, q, by);
}

/** Whether a question can move that way: whether the list would show it somewhere else. */
export function canMove(questions: readonly PlanQuestion[], id: string, to: MoveTo): boolean {
  return moved(questions, id, to) !== null;
}

/** The plan's questions once one has moved. Up or down past the edge of its priority it takes the next one and keeps
 * its place in the list, so the first Medium question moved up becomes the last High one. */
export function movedQuestions(questions: readonly PlanQuestion[], id: string, to: MoveTo): PlanQuestion[] {
  const now = moved(questions, id, to) ?? {};
  return [
    ...LEVELS.flatMap((level) => now[level] ?? atLevel(questions, level)),
    ...questions.filter((x) => x.state !== "current"),
  ];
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

/** A new question, as it is sent; `known_id` names the assumption it is made from. */
export type NewQuestion = { text: string; level: PlanLevel; known_id?: string } & SentUnder;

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
export type QuestionAct = "start" | "link" | "edit" | "answer" | "reopen" | "owner" | "level" | "move" | "remove";

/** Who reads the plan, as far as what they may do on it goes. */
export interface Reader {
  id: string;
  decides: boolean;
  orders: boolean;
  /** Links the team's investigations to its questions. */
  links: boolean;
  /** Can start one here, for the team. */
  starts: boolean;
}

/** What the reader may do with a question, in the order the menu offers it; nothing is offered that the server would
 * refuse them. */
export function questionActs(q: PlanQuestion, reader: Reader): QuestionAct[] {
  const current = q.state === "current";
  const may: Readonly<Record<QuestionAct, boolean>> = {
    start: current && reader.starts,
    link: current && reader.links,
    edit: mayWriteAgain(q, reader),
    answer: current && reader.decides,
    reopen: current && q.status === "answered",
    owner: current && reader.orders,
    level: current && reader.orders,
    // one that is answered has no place to see
    move: current && reader.orders && isOpen(q),
    remove: current && reader.decides,
  };
  return (["start", "link", "edit", "answer", "reopen", "owner", "level", "move", "remove"] as const).filter(
    (act) => may[act],
  );
}
