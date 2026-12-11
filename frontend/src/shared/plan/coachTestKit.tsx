// Opening the coach's panel on a team's plan, for its tests: the plan's Coach button, on the recorded plan of Blue team
// 1 and the coach as Lee (a hunter who leads it) reads it; the coach's state and runs can be set for each test.
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Me, PlanCoach, PlanCoachRun } from "@shared/types";
import { mockApi, nth, renderPage } from "../../test/render";
import coachSample from "../../test/fixtures/api/workspace-plan-coach.json";
import teamList from "../../test/fixtures/api/workspace-plan-list.json";
import top from "../../test/fixtures/api/workspace-plan.json";
import requirements from "../../test/fixtures/api/workspace-plan-requirements.json";
import { CoachButton } from "./CoachButton";
import { hunter, source } from "./planTestKit";

/** The recorded coach: Lee's review with the demo's model policy off, its checks alone. */
export const recorded = coachSample as unknown as PlanCoach;
/** That review. */
export const offlineReview: PlanCoachRun = nth(recorded.runs, 0);

/** The coach as the recording has it, with `changes`. */
export function coachWith(changes: Partial<PlanCoach> = {}): PlanCoach {
  return { ...recorded, ...changes };
}

/** A review a model has answered: the recorded checks, with observations and another reading. */
export function answeredReview(changes: Partial<PlanCoachRun> = {}): PlanCoachRun {
  return {
    ...offlineReview,
    status: "ok",
    alone: null,
    model: "anthropic/claude-haiku-5-5",
    observations: [
      { text: "Two questions under Initial access ask the same thing.", read: "The questions under Initial access" },
      { text: "Nothing asks when the scheduled task first ran.", read: "What we know" },
    ],
    reading: "What if the scheduled task is an administrator's, and the actor never got past the mail server?",
    ...changes,
  };
}

let nextId = 100;

/** A question of Lee's, and the coach's answer. */
export function askRun(question: string, changes: Partial<PlanCoachRun> = {}): PlanCoachRun {
  nextId += 1;
  return {
    ...offlineReview,
    id: nextId,
    kind: "ask",
    question,
    status: "ok",
    checks: null,
    alone: null,
    answer: "- **Start with the beacon.** Which hosts reached 203.0.113.44 first?\n- Who owns `WKS-FIN-07`?",
    model: "anthropic/claude-haiku-5-5",
    ...changes,
  };
}

export const COACH = "/workspaces/:ws/plan/coach";

const MINUTE_MS = 60_000;

/** The coach still answering the person for the next `minutes`, for a run asked at `since` (now by default). */
export function busyFor(minutes = 3, since = new Date()): NonNullable<PlanCoach["busy"]> {
  const until = new Date(since.getTime() + minutes * MINUTE_MS);
  return { investigation_id: null, since: since.toISOString(), until: until.toISOString() };
}

/** The plan's Coach button, and its panel once it is opened; the API mocked with the plan's recordings. */
export function openCoach({
  coach = recorded,
  me = hunter,
  list = teamList,
  plan = top,
  routes = {},
}: {
  coach?: unknown;
  me?: Me;
  list?: unknown;
  plan?: unknown;
  routes?: Record<string, unknown>;
} = {}): ReturnType<typeof mockApi> {
  const api = mockApi({
    [`GET ${COACH}`]: coach,
    "GET /workspaces/:ws/plan/list": list,
    "GET /workspaces/:ws/plan/requirements": requirements,
    "GET /workspaces/:ws/plan": plan,
    ...routes,
  });
  renderPage(<CoachButton source={source} />, { me });
  return api;
}

/** Press Coach, and wait for the panel to show what the coach has. */
export async function pressCoach(): Promise<HTMLElement> {
  await userEvent.click(screen.getByRole("button", { name: "Coach" }));
  return screen.findByRole("dialog", { name: "Coach" });
}
