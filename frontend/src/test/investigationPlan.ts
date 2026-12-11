// A question's investigation plan (GET /workspaces/:ws/plan/questions/:pq/rows), for every test that needs one: the
// server's recorded answers, and builders for what the demo's doesn't hold.
//
// The recording is of one question of the demo, with several technical questions: a source whose data is missing, every
// outcome, and an answer. `workspace-plan-rows.json` is Lee's reading of it (a hunter who leads the team); Mara's
// (Management) and Ian's (the Intel cell) are recorded beside it.
import type { InvestigationPlan, TechQuestion, TechSource, TechStep } from "@shared/types";
import recordedIntel from "./fixtures/api/intel-workspace-plan-rows.json";
import recordedManagement from "./fixtures/api/management-workspace-plan-rows.json";
import recordedHunter from "./fixtures/api/workspace-plan-rows.json";
import { techStatus } from "../shared/plan/techState";
import { MARA, question } from "./planList";

/** The recorded investigation plan as its readers get it. */
export const RECORDED = {
  hunter: recordedHunter as unknown as InvestigationPlan,
  intel: recordedIntel as unknown as InvestigationPlan,
  management: recordedManagement as unknown as InvestigationPlan,
} as const;

let made = 0;

/** A query on a source, not started, as `o` says. */
export function techStep(o: Partial<TechStep> = {}): TechStep {
  return {
    id: `pst_made_${++made}`,
    what: "file_create ext:zip",
    looking_for: "Archives in odd places",
    outcome: "todo",
    note: "",
    by: null,
    at: null,
    cards: [],
    ...o,
  };
}

/** A source with one query, as `o` says. */
export function techSource(o: Partial<TechSource> = {}): TechSource {
  return { id: `psc_made_${++made}`, name: "EDR", gap: "", steps: [techStep()], ...o };
}

/** A technical question with one source, as `o` says. */
export function techQuestion(o: Partial<TechQuestion> = {}): TechQuestion {
  return {
    id: `prw_made_${++made}`,
    text: "Were archives created on the file servers?",
    why: "",
    ttps: [],
    sources: [techSource()],
    investigation: null,
    answer: null,
    version: 1,
    ...o,
  };
}

/** What makes a technical question answered. */
export function techAnswer(text = "Three of them."): Pick<TechQuestion, "answer"> {
  return { answer: { text, by: MARA, at: new Date().toISOString() } };
}

/** An investigation plan with these technical questions, which the reader works on; as `o` says. */
export function investigationPlan(rows: TechQuestion[], o: Partial<InvestigationPlan> = {}): InvestigationPlan {
  const answered = rows.filter((t) => t.answer).length;
  return {
    question: question({
      id: RECORDED.hunter.question.id,
      text: "Are there other archives?",
      rows: rows.length,
      rows_answered: answered,
      rows_started: rows.filter((t) => techStatus(t) !== "open").length,
    }),
    hypothesis: null,
    requirement: null,
    rows,
    works: true,
    decides: false,
    orders: false,
    ...o,
  };
}
