// What a team's plan lists (GET /workspaces/:ws/plan/list) and what waits on the plans (GET /plans/waiting), for every
// test that needs them. They are written here, to the API's types, until the server's answers are recorded; then
// `planList`, `deciderPlanList` and `plansWaiting` return the recordings, and nothing else changes.
//
// Tests read what they need from the list (`oneWith`) rather than by its words, so a recording can take its place. The
// list names the requirements of `workspace-plan-requirements.json` by id, and that file's reader (Lee, the person in
// `me-investigator.json`) suggested one of its hypotheses: the recordings of all three have to come from one run.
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
import recordedWaiting from "./fixtures/api/plans-waiting.json";
import tactics from "./fixtures/api/tactics.json";
import requirements from "./fixtures/api/workspace-plan-requirements.json";

const reader = (meInvestigator as unknown as Me).user;

/** The hunter who reads the team's recordings. */
export const LEE: PlanPerson = { id: reader.id, name: reader.name };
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

/** A team's plan two days into an intrusion: a hypothesis or two under most tactics, one refuted, one that the reader
 * suggested, one with a change suggested, and a tactic with TTP reports that nobody expected. */
const TYPICAL: readonly PlanHypothesis[] = [
  hypothesis({
    id: "phy_phishing",
    tactic: "initial-access",
    text: "The actor got in through a phishing attachment opened in finance",
    why: "WINWORD.EXE started PowerShell on WKS-FIN-07 three minutes after the email arrived.",
    verdict: "supported",
    requirement_ids: requirementIds(3),
  }),
  hypothesis({
    id: "phy_vpn",
    tactic: "initial-access",
    text: "The actor got in through the VPN with sprayed passwords",
    why: "Investigation #3 found password spraying against the VPN gateway the week before.",
    verdict: "refuted",
    requirement_ids: requirementIds(3),
  }),
  hypothesis({
    id: "phy_tasks",
    tactic: "persistence",
    text: "The actor keeps a way back in through scheduled tasks",
    why: "The task on WKS-HR-02 starts upd.exe, which calls 203.0.113.80 every 15 minutes.",
    requirement_ids: requirementIds(2),
  }),
  hypothesis({
    id: "phy_kerberoast",
    tactic: "credential-access",
    text: "The actor is stealing service-account passwords by Kerberoasting",
    why: "Investigation #4 found RC4 service-ticket requests from WKS-FIN-03.",
    requirement_ids: requirementIds(4),
  }),
  hypothesis({
    id: "phy_lateral",
    tactic: "lateral-movement",
    text: "The actor moves with j.moreno's account over SMB",
    why: "j.moreno signed in to FS-01 over SMB.",
    requirement_ids: requirementIds(2, 4),
    change: change({
      id: "phy_lateral_change",
      text: "The actor moves with j.moreno's account over SMB and RDP",
      why: "j.moreno signed in to FS-01 over SMB; WKS-HR-02 had an RDP logon from WKS-OPS-11 before the task appeared.",
    }),
  }),
  hypothesis({
    id: "phy_staging",
    tactic: "collection",
    text: "The actor stages finance documents on the file servers before taking them",
    verdict: "supported",
    requirement_ids: requirementIds(1),
  }),
  hypothesis({
    id: "phy_control",
    tactic: "command-and-control",
    text: "The actor still controls WKS-FIN-07 from outside",
    verdict: "supported",
    requirement_ids: requirementIds(2),
  }),
  hypothesis({
    id: "phy_https",
    tactic: "exfiltration",
    text: "The actor takes data out over HTTPS to 198.51.100.23",
    verdict: "supported",
    requirement_ids: requirementIds(1),
  }),
  hypothesis({
    id: "phy_mapped",
    tactic: "discovery",
    text: "The actor mapped the domain from WKS-FIN-07 before moving on",
    why: "net group and nltest ran on WKS-FIN-07 at 15:12 on 21 September.",
    state: "suggested",
    requirement_ids: requirementIds(4),
    by: LEE,
    at: hoursAgo(2),
  }),
];

const REPORTS: Readonly<Record<string, number>> = {
  "initial-access": 2,
  execution: 1,
  persistence: 1,
  "credential-access": 1,
  exfiltration: 3,
};

/** The typical plan as a hunter on the team reads it, with what `o` changes. */
export function planList(o: Partial<PlanList> = {}): PlanList {
  return { hypotheses: [...TYPICAL], tactics: planTactics(REPORTS), decides: false, ...o };
}

/** The typical plan as Management or the Intel cell reads it, who decide, with what `o` changes. */
export function deciderPlanList(o: Partial<PlanList> = {}): PlanList {
  return planList({ decides: true, ...o });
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

/** What waits on the teams' plans, with what `o` changes. The recording predates hypotheses: this adds an empty list of
 * them. */
export function plansWaiting(o: Partial<PlansWaiting> = {}): PlansWaiting {
  return { hypotheses: [], ...recordedWaiting, ...o };
}
