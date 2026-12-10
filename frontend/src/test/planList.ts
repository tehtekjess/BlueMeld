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
  PlanPerson,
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

/** Every tactic in the matrix's order, with the TTP reports filed under some of them. */
export function planTactics(reports: Readonly<Record<string, number>> = {}): PlanTactic[] {
  return tactics.map((t) => ({ id: t.shortname, name: t.name, ttp_reports: reports[t.shortname] ?? 0 }));
}

/** The demo's plan as Lee, a hunter on the team, reads it, with what `o` changes: a hypothesis or two under most
 * tactics, one refuted, one that Lee suggested, and one with a change suggested. */
export function planList(o: Partial<PlanList> = {}): PlanList {
  return { ...(recordedList as PlanList), ...o };
}

/** The same plan as Management or the Intel cell reads it, who decide, with what `o` changes. */
export function deciderPlanList(o: Partial<PlanList> = {}): PlanList {
  return { ...(recordedDeciderList as PlanList), ...o };
}

/** A plan nobody has written a hypothesis on. */
export function emptyPlanList(o: Partial<PlanList> = {}): PlanList {
  return planList({ hypotheses: [], tactics: planTactics(), ...o });
}

const MAX_HYPOTHESES = 100;
const MAX_WAITING = 20;
/** Words with nowhere to break. */
export const UNBROKEN = "x".repeat(80);
const LONG =
  "The actor used the finance share's service account to read every folder the payroll team can open, built one " +
  "archive a night under C:\\ProgramData\\Package Cache, and moved each to a server it controls before morning";

/** The most the limits allow: a hypothesis under every tactic, 100 in all, 20 things waiting, the longest words. */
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
        i < MAX_WAITING / 2
          ? change({
              text: `${LONG}, or so the logs say`,
              tactic: "impact",
              why: UNBROKEN,
              requirement_ids: requirementIds(1),
            })
          : null,
    }),
  );
  const suggested = Array.from({ length: MAX_WAITING / 2 }, (_, i) =>
    hypothesis({ id: `phy_new_${i}`, tactic: all[i]!.id, text: LONG, state: "suggested", by: ALICE }),
  );
  return planList({
    hypotheses: [...hypotheses, ...suggested],
    tactics: all.map((t, i) => ({ ...t, ttp_reports: i * 11 })),
    ...o,
  });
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
