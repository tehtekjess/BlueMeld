// A technical question as its editor holds it, apart from any screen: what is typed, what each change makes of it, and
// what saving it sends (SPEC 2.21).
import type { TechQuestion } from "../types";

/** A query or an action being written. `key` tells it from the others while it has no id of its own. */
export interface StepDraft {
  key: string;
  /** Null for one that isn't saved yet. */
  id: string | null;
  what: string;
  looking_for: string;
  /** Just added, so the cursor goes to it. */
  fresh?: boolean;
}

/** A source being written. */
export interface SourceDraft {
  key: string;
  id: string | null;
  name: string;
  gap: string;
  steps: readonly StepDraft[];
  fresh?: boolean;
}

/** A technical question being written. */
export interface TechDraft {
  text: string;
  why: string;
  /** Technique ids as they are typed: "T1059, T1074.002". */
  ttps: string;
  sources: readonly SourceDraft[];
}

let made = 0;

function newKey(): string {
  made += 1;
  return `new-${made}`;
}

/** A query not written yet. */
function newStep(fresh = false): StepDraft {
  return { key: newKey(), id: null, what: "", looking_for: "", fresh };
}

/** A source not named yet, with a query to write. */
function newSource(): SourceDraft {
  return { key: newKey(), id: null, name: "", gap: "", steps: [newStep()], fresh: true };
}

/** A stored technical question, as its editor opens on it. */
export function draftOf(t: TechQuestion): TechDraft {
  return {
    text: t.text,
    why: t.why,
    ttps: t.ttps.map((ttp) => ttp.id).join(", "),
    sources: t.sources.map((s) => ({
      key: s.id,
      id: s.id,
      name: s.name,
      gap: s.gap,
      steps: s.steps.map((k) => ({ key: k.id, id: k.id, what: k.what, looking_for: k.looking_for })),
    })),
  };
}

// ---- changing it --------------------------------------------------------------------------------------------

export type SourceFields = Pick<SourceDraft, "name" | "gap">;
export type StepFields = Pick<StepDraft, "what" | "looking_for">;

/** A change to what is being written. Sources and queries are named by their keys. */
export type TechEdit =
  | { do: "words"; set: Partial<Pick<TechDraft, "text" | "why" | "ttps">> }
  | { do: "source"; source: string; set: Partial<SourceFields> }
  | { do: "step"; source: string; step: string; set: Partial<StepFields> }
  | { do: "add source" }
  | { do: "add step"; source: string }
  | { do: "drop source"; source: string }
  | { do: "drop step"; source: string; step: string }
  /** Take another draft in its place. */
  | { do: "take"; draft: TechDraft };

function withSource(d: TechDraft, key: string, change: (s: SourceDraft) => SourceDraft): TechDraft {
  return { ...d, sources: d.sources.map((s) => (s.key === key ? change(s) : s)) };
}

/** What is being written, once it is changed. What a change doesn't touch stays the same object. */
export function edited(d: TechDraft, e: TechEdit): TechDraft {
  switch (e.do) {
    case "words":
      return { ...d, ...e.set };
    case "source":
      return withSource(d, e.source, (s) => ({ ...s, ...e.set }));
    case "step":
      return withSource(d, e.source, (s) => ({
        ...s,
        steps: s.steps.map((k) => (k.key === e.step ? { ...k, ...e.set } : k)),
      }));
    case "add source":
      return { ...d, sources: [...d.sources, newSource()] };
    case "add step":
      return withSource(d, e.source, (s) => ({ ...s, steps: [...s.steps, newStep(true)] }));
    case "drop source":
      return { ...d, sources: d.sources.filter((s) => s.key !== e.source) };
    case "drop step":
      return withSource(d, e.source, (s) => ({ ...s, steps: s.steps.filter((k) => k.key !== e.step) }));
    case "take":
      return e.draft;
  }
}

// ---- sending it ---------------------------------------------------------------------------------------------

/** A query or an action as it is sent: with its id once it is stored. */
export interface SentStep extends StepFields {
  id?: string;
}

export interface SentSource extends SourceFields {
  id?: string;
  steps: SentStep[];
}

/** A technical question as it is sent, whole. */
export interface SentTech {
  text: string;
  why: string;
  ttps: string[];
  sources: SentSource[];
}

/** The technique ids typed, in order: "T1059, t1074.002" is two. */
export function ttpsIn(typed: string): string[] {
  return typed
    .split(/[\s,;]+/)
    .filter((t) => t !== "")
    .map((t) => t.toUpperCase());
}

/** A new query with nothing in it isn't one: it is left out of what is sent. */
function isBlankStep(k: StepDraft): boolean {
  return k.id === null && k.what.trim() === "" && k.looking_for.trim() === "";
}

function isBlankSource(s: SourceDraft): boolean {
  return s.id === null && s.name.trim() === "" && s.gap.trim() === "" && s.steps.every(isBlankStep);
}

/** What saving it sends. */
export function sentTech(d: TechDraft): SentTech {
  return {
    text: d.text.trim(),
    why: d.why.trim(),
    ttps: ttpsIn(d.ttps),
    sources: d.sources
      .filter((s) => !isBlankSource(s))
      .map((s) => ({
        ...(s.id !== null && { id: s.id }),
        name: s.name.trim(),
        gap: s.gap.trim(),
        steps: s.steps
          .filter((k) => !isBlankStep(k))
          .map((k) => ({
            ...(k.id !== null && { id: k.id }),
            what: k.what.trim(),
            looking_for: k.looking_for.trim(),
          })),
      })),
  };
}

/** Whether saving the two would send the same. */
export function sameTech(a: SentTech, b: SentTech): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

const TECHNIQUE_ID = /^T\d{4}(\.\d{3})?$/;

/** The first of the TTPs that isn't a technique's id. */
export function wrongTtp(sent: SentTech): string | undefined {
  return sent.ttps.find((t) => !TECHNIQUE_ID.test(t));
}

/** Why it can't be sent, as a sentence; null when it can. The server says the rest. */
export function techProblem(sent: SentTech): string | null {
  if (sent.text === "") return "Write the technical question.";
  const wrong = wrongTtp(sent);
  if (wrong !== undefined) return `Write a TTP as a technique's ID, such as T1059 or T1059.001, and not “${wrong}”.`;
  if (sent.sources.some((s) => s.name === "")) return "Name every source.";
  if (sent.sources.some((s) => s.steps.some((k) => k.what === "")))
    return "Write what to run, in every query or action.";
  return null;
}

/** The same, with nothing stored yet: what adds it again once someone has removed it. */
export function asNew(sent: SentTech): SentTech {
  return {
    ...sent,
    sources: sent.sources.map(({ name, gap, steps }) => ({
      name,
      gap,
      steps: steps.map(({ what, looking_for }) => ({ what, looking_for })),
    })),
  };
}
