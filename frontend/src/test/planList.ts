// What a team's plan lists (GET /workspaces/:ws/plan/list) and what waits on the plans (GET /plans/waiting), for every
// test that needs them: the server's recorded answers, and builders for what the demo's plan doesn't hold.
//
// Tests read what they need from the list (`oneWith`) rather than by its words, so recording again breaks none. The
// list names the requirements of `workspace-plan-requirements.json` by id, and that file's reader (Lee, the person in
// `me-investigator.json`) suggested one of its hypotheses: all three are recorded in one run.
import type {
  Me,
  PlanHypothesis,
  PlanHypothesisChange,
  PlanList,
  PlanNotExpected,
  PlanPerson,
  PlanQuestion,
  PlanQuestionChange,
  PlanQuestionInvestigation,
  PlanRequirements,
  PlansWaiting,
  PlanTactic,
} from "@shared/types";
import meInvestigator from "./fixtures/api/me-investigator.json";
import recordedDeciderList from "./fixtures/api/management-workspace-plan-list.json";
import recordedWaiting from "./fixtures/api/plans-waiting.json";
import tactics from "./fixtures/api/tactics.json";
import recordedList from "./fixtures/api/workspace-plan-list.json";
import requirements from "./fixtures/api/workspace-plan-requirements.json";

const reader = (meInvestigator as unknown as Me).user;

/** The hunter who reads the team's recordings. */
export const LEE: PlanPerson = { id: reader.id, name: reader.name };
/** Someone on the team who made nothing that the recordings hold. */
export const QUINN: PlanPerson = { id: "usr_quinn", name: "Quinn Avery" };
/** Someone else on the team. */
export const ALICE: PlanPerson = { id: "usr_alice", name: "Alice Hunter" };
/** Someone who decides. */
export const MARA: PlanPerson = { id: "usr_mara", name: "Mara Okafor" };

const listed = (requirements as unknown as PlanRequirements).requirements;

/** The ids of the requirements at these places on the list. */
export function requirementIds(...places: number[]): string[] {
  return places.map((n) => {
    const r = listed[n - 1];
    if (!r) throw new Error(`No requirement ${n}: the recording has ${listed.length}`);
    return r.id;
  });
}

const HOUR_MS = 3_600_000;

function hoursAgo(h: number): string {
  return new Date(Date.now() - h * HOUR_MS).toISOString();
}

let made = 0;

/** A hypothesis on the plan, as `o` says. */
export function hypothesis(o: Partial<PlanHypothesis> = {}): PlanHypothesis {
  const at = hoursAgo(5);
  return {
    id: `phy_made_${++made}`,
    tactic: "persistence",
    text: "The actor keeps a way back in through scheduled tasks",
    why: "",
    verdict: "testing",
    state: "current",
    requirement_ids: [],
    by: MARA,
    at,
    updated_at: at,
    decided_by: null,
    decided_at: null,
    change: null,
    ...o,
  };
}

/** A change waiting for approval, which sets what `o` says and leaves the rest alone. */
export function change(o: Partial<PlanHypothesisChange> = {}): PlanHypothesisChange {
  return {
    id: `phy_made_${++made}`,
    tactic: null,
    text: null,
    why: null,
    requirement_ids: null,
    by: ALICE,
    at: hoursAgo(1),
    ...o,
  };
}

/** A question on the plan, as `o` says: under no hypothesis, unless it says which. */
export function question(o: Partial<PlanQuestion> = {}): PlanQuestion {
  const at = hoursAgo(3);
  return {
    id: `pqn_made_${++made}`,
    text: "Where else did the actor sign in?",
    hypothesis_id: null,
    requirement: null,
    level: "medium",
    state: "current",
    status: "open",
    owner: null,
    answer: null,
    reopened: null,
    rows: 0,
    rows_answered: 0,
    rows_started: 0,
    by: MARA,
    at,
    updated_at: at,
    decided_by: null,
    decided_at: null,
    change: null,
    investigations: [],
    ...o,
  };
}

/** An investigation that works a question, as `o` says: an open one, with no TTP report. */
export function worked(o: Partial<PlanQuestionInvestigation> = {}): PlanQuestionInvestigation {
  const number = ++made;
  return { id: `inv_made_${number}`, number, title: "Beacon from WKS-OPS-11", status: "open", ttp_reports: 0, ...o };
}

/** What makes a question answered, with the words of its answer. */
export function answered(text = "No."): Pick<PlanQuestion, "status" | "answer"> {
  return { status: "answered", answer: { text, by: MARA, at: hoursAgo(2) } };
}

/** What makes an answered question reopened, and why it was. */
export function reopened(why = "Only one server was searched."): Pick<PlanQuestion, "status" | "answer" | "reopened"> {
  return { ...answered(), status: "reopened", reopened: { why, by: ALICE, at: hoursAgo(1) } };
}

/** What a question under the requirement at this place on the list sits under; `on_list: false` once it closed. */
export function underRequirement(place: number, onList = true): Pick<PlanQuestion, "requirement"> {
  const r = listed[place - 1];
  if (!r) throw new Error(`No requirement ${place}: the recording has ${listed.length}`);
  return { requirement: { id: r.id, text: r.text, on_list: onList } };
}

/** A change to a question waiting for approval, which sets what `o` says and leaves the rest alone. */
export function questionChange(o: Partial<PlanQuestionChange> = {}): PlanQuestionChange {
  return {
    id: `pqn_made_${++made}`,
    text: null,
    hypothesis_id: null,
    requirement_id: null,
    by: ALICE,
    at: hoursAgo(1),
    ...o,
  };
}

/** Why a tactic is not expected, as Management says it. */
export function notExpected(reason = "Nothing points there."): PlanNotExpected {
  return { reason, by: MARA, at: hoursAgo(4) };
}

/** Every tactic in the matrix's order, with the TTP reports filed under some of them, and why some aren't expected. */
export function planTactics(
  reports: Readonly<Record<string, number>> = {},
  off: Readonly<Record<string, PlanNotExpected>> = {},
): PlanTactic[] {
  return tactics.map(({ shortname, name }) => ({
    id: shortname,
    name,
    ttp_reports: reports[shortname] ?? 0,
    not_expected: off[shortname] ?? null,
  }));
}

/** With hypotheses of its own, a plan has no questions but those it gives: the recorded ones sit under others. The
 * investigations that serve none stay as they were recorded. */
function withChanges(list: PlanList, o: Partial<PlanList>): PlanList {
  return { ...list, ...(o.hypotheses && { questions: [] }), ...o };
}

/** The demo's plan as Lee reads it, a hunter who leads the team (so `orders`), with what `o` changes: a hypothesis or
 * two under most tactics, one refuted, one that Lee suggested, and one with a change suggested; a tactic that is not
 * expected; thirteen questions, one of them reopened, one under a requirement, and one with a change Lee suggested; and
 * one that Alice suggested. */
export function planList(o: Partial<PlanList> = {}): PlanList {
  return withChanges(recordedList as PlanList, o);
}

/** The same plan as Management or the Intel cell reads it, who decide, with what `o` changes. */
export function deciderPlanList(o: Partial<PlanList> = {}): PlanList {
  return withChanges(recordedDeciderList as PlanList, o);
}

/** A plan nobody has written anything on. */
export function emptyPlanList(o: Partial<PlanList> = {}): PlanList {
  return planList({ hypotheses: [], questions: [], tactics: planTactics(), unlinked: [], ...o });
}

const MAX_HYPOTHESES = 100;
const MAX_QUESTIONS = 300;
/** Of the twenty that may wait at once: hypotheses suggested, changes to hypotheses, questions, and changes to them. */
const WAITING_OF_EACH = 5;
/** The last of the questions sit straight under a requirement. */
const UNDER_REQUIREMENTS = 12;
/** Words with nowhere to break. */
export const UNBROKEN = "x".repeat(80);
const LONG =
  "The actor used the finance share's service account to read every folder the payroll team can open, built one " +
  "archive a night under C:\\ProgramData\\Package Cache, and moved each to a server it controls before morning";

/** The questions of the heaviest plan, in the order they are worked: every status, the longest words and answers. */
function heaviestQuestions(hypotheses: readonly PlanHypothesis[]): PlanQuestion[] {
  const levels = ["high", "medium", "low"] as const;
  const questions = Array.from({ length: MAX_QUESTIONS }, (_, i) =>
    question({
      id: `pqn_heavy_${i}`,
      text: i % 9 === 0 ? `${LONG}? (${i + 1}) ${UNBROKEN}` : `Question ${i + 1}: was host group ${i} reached?`,
      level: levels[Math.floor((i * levels.length) / MAX_QUESTIONS)],
      owner: i % 4 ? { id: ALICE.id, name: i % 8 === 1 ? `Alexandria ${UNBROKEN}` : ALICE.name } : null,
      ...(i % 3 === 1 && answered(i % 2 ? `${LONG}. `.repeat(20).trim() : "No.")),
      ...(i % 3 === 2 && reopened(`${LONG}. ${UNBROKEN}`)),
      ...(i >= MAX_QUESTIONS - UNDER_REQUIREMENTS
        ? underRequirement(1 + (i % 4), i % 2 === 0)
        : { hypothesis_id: hypotheses[i % hypotheses.length]!.id }),
      ...(i < WAITING_OF_EACH && {
        change: questionChange({ text: `${LONG}, or so they say?`, hypothesis_id: hypotheses[i + 1]!.id }),
      }),
    }),
  );
  const suggested = Array.from({ length: WAITING_OF_EACH }, (_, i) =>
    question({
      id: `pqn_new_${i}`,
      text: `${LONG}?`,
      hypothesis_id: hypotheses[i]!.id,
      level: levels[i % levels.length],
      state: "suggested",
      by: ALICE,
    }),
  );
  return [...questions, ...suggested];
}

/** The most the limits allow: a hypothesis under every tactic, 100 in all, 300 questions, 20 things waiting, the
 * longest words. */
export function heaviestPlanList(o: Partial<PlanList> = {}): PlanList {
  const all = planTactics();
  const hypotheses = Array.from({ length: MAX_HYPOTHESES }, (_, i) =>
    hypothesis({
      id: `phy_heavy_${i}`,
      tactic: all[i % all.length]!.id,
      text: i % 7 === 0 ? `${LONG} (${i + 1}) ${UNBROKEN}` : `Hypothesis ${i + 1}: the actor works on host group ${i}`,
      why: i % 3 === 0 ? `${LONG}. `.repeat(8).trim() : "",
      verdict: (["testing", "supported", "refuted"] as const)[i % 3],
      requirement_ids: i % 2 ? requirementIds(1, 2, 3, 4) : [],
      change:
        i < WAITING_OF_EACH
          ? change({
              text: `${LONG}, or so the logs say`,
              tactic: "impact",
              why: UNBROKEN,
              requirement_ids: requirementIds(1),
            })
          : null,
    }),
  );
  const suggested = Array.from({ length: WAITING_OF_EACH }, (_, i) =>
    hypothesis({ id: `phy_new_${i}`, tactic: all[i]!.id, text: LONG, state: "suggested", by: ALICE }),
  );
  return planList({
    hypotheses: [...hypotheses, ...suggested],
    questions: heaviestQuestions(hypotheses),
    tactics: all.map((t, i) => ({ ...t, ttp_reports: i * 11 })),
    ...o,
  });
}

/** The first question on `list` that `test` picks; fails the test when there is none. */
export function questionWith(list: PlanList, test: (q: PlanQuestion) => boolean): PlanQuestion {
  const q = list.questions.find(test);
  if (!q) throw new Error("The plan has no such question");
  return q;
}

/** The first hypothesis on `list` that `test` picks; fails the test when there is none. */
export function oneWith(list: PlanList, test: (h: PlanHypothesis) => boolean): PlanHypothesis {
  const h = list.hypotheses.find(test);
  if (!h) throw new Error("The plan has no such hypothesis");
  return h;
}

/** What waits on the teams' plans, with what `o` changes. */
export function plansWaiting(o: Partial<PlansWaiting> = {}): PlansWaiting {
  return { ...recordedWaiting, ...o };
}
