// When somebody saves a technical question while another person is editing it (SPEC 2.21): what they changed, and the
// edit with their changes brought in.
import type { TechQuestion } from "../types";
import { draftOf, sentTech, type SentTech, type SourceDraft, type StepDraft, type TechDraft } from "./techDraft";
import { outcomeLook } from "./techState";

// ---- bringing their changes in ------------------------------------------------------------------------------

/** One thing as it was when the editor opened, as it is stored now, and as it is being written: what wasn't changed
 * takes what is stored now, and what was stays. */
function kept<T>(was: T | undefined, now: T, mine: T): T {
  return mine === was ? now : mine;
}

/** The items being written, with what was done to the stored ones meanwhile: one that was removed goes, unless it was
 * changed here (it is then a new one), one that was added joins at the end, and the others are merged. */
function merged<T extends { id: string | null }>(
  was: readonly T[],
  now: readonly T[],
  mine: readonly T[],
  how: { merge: (was: T | undefined, now: T, mine: T) => T; same: (a: T, b: T) => boolean; renew: (x: T) => T },
): T[] {
  const inWas = new Map(was.map((x) => [x.id, x]));
  const inNow = new Map(now.map((x) => [x.id, x]));
  const shown = mine.flatMap((x) => {
    const old = inWas.get(x.id);
    if (x.id === null || old === undefined) return [x];
    const stored = inNow.get(x.id);
    if (stored) return [how.merge(old, stored, x)];
    return how.same(old, x) ? [] : [how.renew(x)];
  });
  return [...shown, ...now.filter((x) => !inWas.has(x.id))];
}

function mergedSteps(was: readonly StepDraft[], now: readonly StepDraft[], mine: readonly StepDraft[]): StepDraft[] {
  return merged(was, now, mine, {
    merge: (old, stored, x) => ({
      ...x,
      what: kept(old?.what, stored.what, x.what),
      looking_for: kept(old?.looking_for, stored.looking_for, x.looking_for),
    }),
    same: (a, b) => a.what === b.what && a.looking_for === b.looking_for,
    renew: (x) => ({ ...x, id: null }),
  });
}

function sameSource(a: SourceDraft, b: SourceDraft): boolean {
  const parts = (s: SourceDraft): unknown => [s.name, s.gap, s.steps.map((k) => [k.id, k.what, k.looking_for])];
  return JSON.stringify(parts(a)) === JSON.stringify(parts(b));
}

/** What is being written of a technical question, with what somebody saved meanwhile brought in: their change to what
 * wasn't changed here, what they added, and not what they removed. Where both changed a thing, it stays as it is
 * written here. */
export function broughtIn(opened: TechQuestion, now: TechQuestion, mine: TechDraft): TechDraft {
  const [was, stored] = [draftOf(opened), draftOf(now)];
  return {
    text: kept(was.text, stored.text, mine.text),
    why: kept(was.why, stored.why, mine.why),
    ttps: kept(was.ttps, stored.ttps, mine.ttps),
    sources: merged(was.sources, stored.sources, mine.sources, {
      merge: (old, s, x) => ({
        ...x,
        name: kept(old?.name, s.name, x.name),
        gap: kept(old?.gap, s.gap, x.gap),
        steps: mergedSteps(old?.steps ?? [], s.steps, x.steps),
      }),
      same: sameSource,
      renew: (x) => ({ ...x, id: null, steps: x.steps.map((k) => ({ ...k, id: null })) }),
    }),
  };
}

// ---- saying what they changed -------------------------------------------------------------------------------

/** A part of a technical question that somebody changed. */
export interface TechChange {
  id: string;
  /** "Why it is asked", "Source", "Query on EDR". */
  part: string;
  /** Empty for a part that they added, or took out. */
  before: string;
  after: string;
  /** It was changed here too, and stays as it is written here. */
  yours: boolean;
  /** It was taken out here, or is of a query that was, so it goes when this is saved. */
  out: boolean;
  /** It is one of several, a source or a query, which somebody can add or take out. */
  oneOfSeveral: boolean;
}

interface Part {
  id: string;
  part: string;
  text: string;
  oneOfSeveral: boolean;
}

function lines(...said: readonly string[]): string {
  return said.filter((s) => s !== "").join("\n");
}

/** The parts of a technical question that can change, in words. */
function partsOf(t: SentTech): Part[] {
  return [
    { id: "text", part: "The technical question", text: t.text, oneOfSeveral: false },
    { id: "why", part: "Why it is asked", text: t.why, oneOfSeveral: false },
    { id: "ttps", part: "TTPs", text: t.ttps.join(", "), oneOfSeveral: false },
    ...t.sources.flatMap((s) => [
      { id: s.id ?? "", part: "Source", text: lines(s.name, s.gap && `Missing: ${s.gap}`), oneOfSeveral: true },
      ...s.steps.map((k) => ({
        id: k.id ?? "",
        part: `Query or action on ${s.name}`,
        text: lines(k.what, k.looking_for && `Looking for: ${k.looking_for}`),
        oneOfSeveral: true,
      })),
    ]),
  ].filter((p) => p.id !== "");
}

/** What ends the id of a query's result; the rest is the query's. */
const RESULT = "-result";

function queryOf(resultId: string): string {
  return resultId.slice(0, -RESULT.length);
}

/** What came of each query, in words: a result shows as a change, though nobody types it here. */
function resultsOf(t: TechQuestion): Part[] {
  return t.sources.flatMap((s) =>
    s.steps.map((k) => ({
      id: k.id + RESULT,
      part: `Result on ${s.name}`,
      text: lines(outcomeLook(k.outcome).label, k.note),
      oneOfSeveral: false,
    })),
  );
}

function byId(parts: readonly Part[]): ReadonlyMap<string, Part> {
  return new Map(parts.map((p) => [p.id, p]));
}

/** What somebody changed of a technical question while `mine` was being written from it as it was `opened`. */
export function changedMeanwhile(opened: TechQuestion, now: TechQuestion, mine: TechDraft): TechChange[] {
  const here = byId(partsOf(sentTech(mine)));
  const words = differences(partsOf(sentTech(draftOf(opened))), partsOf(sentTech(draftOf(now)))).map((d) => {
    const written = here.get(d.id)?.text;
    const out = written === undefined && d.before !== "" && d.after !== "";
    return { ...d, yours: written !== undefined && written !== d.before, out };
  });
  // the result of a query that was added, or taken out, goes without saying
  const results = differences(resultsOf(opened), resultsOf(now)).filter((d) => d.before !== "" && d.after !== "");
  return [...words, ...results.map((d) => ({ ...d, yours: false, out: !here.has(queryOf(d.id)) }))];
}

/** The parts that differ between the two, those that only one of them has among them. */
function differences(was: readonly Part[], is: readonly Part[]): Omit<TechChange, "yours" | "out">[] {
  const [before, after] = [byId(was), byId(is)];
  return [...new Map([...before, ...after]).values()]
    .map(({ id, part, oneOfSeveral }) => ({
      id,
      part,
      oneOfSeveral,
      before: before.get(id)?.text ?? "",
      after: after.get(id)?.text ?? "",
    }))
    .filter((d) => d.before !== d.after);
}
