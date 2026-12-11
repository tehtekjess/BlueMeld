// The coach's checks of a team's plan as the panel words them (SPEC 5), each with the one thing to do about it: the
// plan's own dialog, filled in. A check is kept as it was when the review was asked for, and read against the plan as
// it is now: one the plan has answered since is done, and one about something that has left the plan is gone; neither
// has anything left to do, nor counts. One with a question waiting for approval has nothing to do from the panel
// either, and says why.
import { plural } from "../format";
import type { PlanCoachCheck, PlanKnown, PlanList, PlanRequirement } from "../types";
import { addLabel } from "./hypotheses";
import type { PlanDialog } from "./PlanDialogs";
import { tacticName } from "./tactics";

/** What the panel reads the checks against: the plan as it is now, once it has loaded. */
export interface CheckContext {
  list: PlanList | undefined;
  /** The team's assumptions. */
  assumptions: readonly PlanKnown[] | undefined;
  requirements: readonly PlanRequirement[] | undefined;
  /** The organization's name for Management. */
  management: string;
}

/** Where a check stands now: still open, answered by the plan since the review, or about something gone from it. */
export type CheckState = "open" | "done" | "gone";

/** A check in words, and what the reader can do about it from the panel. */
export interface CheckLine {
  key: string;
  text: string;
  /** What of the plan the check read to find it. */
  read: string;
  state: CheckState;
  /** The button: its words, and the dialog it opens; none when there is nothing to do from here. */
  act: { label: string; dialog: PlanDialog } | null;
  /** Why there is nothing to do from here, when the plan has moved on since the review. */
  note: string | null;
}

type Words = Pick<CheckLine, "key" | "text" | "read">;

/** A check with nothing to do from the panel: done or gone, with why; or open, with why or (unloaded) nothing. */
function settled(line: Words, state: CheckState, note: string | null): CheckLine {
  return { ...line, state, act: null, note };
}

function open(line: Words, act: CheckLine["act"]): CheckLine {
  return { ...line, state: "open", act, note: null };
}

function nameOf(ctx: CheckContext, tactic: string): string {
  const known = ctx.list?.tactics.find((t) => t.id === tactic);
  return tacticName(known ?? { id: tactic, name: tactic.replace(/-/g, " ") });
}

/** "Add a hypothesis" for someone who decides, "Suggest a hypothesis" for anyone else, opening its dialog. */
function hypothesisAct(list: PlanList, dialog: PlanDialog): CheckLine["act"] {
  return { label: addLabel(list.decides), dialog };
}

function tacticLine(ctx: CheckContext, check: PlanCoachCheck & { tactic: string; reports: number }): CheckLine {
  const name = nameOf(ctx, check.tactic);
  const reports = plural(check.reports, "TTP report");
  const unexpected = check.kind === "tactic_not_expected_reports";
  const line = {
    key: `${check.kind}:${check.tactic}`,
    text: unexpected
      ? `${name} is marked as not expected, and has ${reports}.`
      : `${name} has ${reports} and no hypothesis.`,
    read: unexpected ? `The TTP reports under ${name}, and why it isn't expected` : `The TTP reports under ${name}`,
  };
  const list = ctx.list;
  if (!list) return settled(line, "open", null);
  const tactic = list.tactics.find((t) => t.id === check.tactic);
  if (!tactic) return settled(line, "gone", "It is no longer in the catalog.");
  if (unexpected && !tactic.not_expected) return settled(line, "done", "It is no longer marked as not expected.");
  const covered = list.hypotheses.some((h) => h.tactic === check.tactic && h.state === "current");
  if (!unexpected && covered) return settled(line, "done", "A hypothesis under it is on the plan now.");
  return open(line, hypothesisAct(list, { kind: "hypothesis", tactic: check.tactic }));
}

function assumptionLine(ctx: CheckContext, check: Extract<PlanCoachCheck, { kind: "assumption_untested" }>): CheckLine {
  const line = {
    key: `${check.kind}:${check.known_id}`,
    text: `Nothing on the plan tests the assumption “${check.text}”`,
    read: "What we know",
  };
  if (!ctx.list || !ctx.assumptions) return settled(line, "open", null);
  const now = ctx.assumptions.find((k) => k.id === check.known_id);
  if (!now) return settled(line, "gone", "It has left the plan.");
  if (now.ruled_out) return settled(line, "done", "It has been ruled out since.");
  if (now.question?.state === "current") return settled(line, "done", "A question on the plan tests it now.");
  if (now.question) return settled(line, "open", "A question that tests it waits for approval.");
  const label = ctx.list.decides ? "Turn into a question" : "Suggest a question";
  return open(line, { label, dialog: { kind: "question", tests: now } });
}

function hypothesisLine(
  ctx: CheckContext,
  check: Extract<PlanCoachCheck, { kind: "hypothesis_no_question" }>,
): CheckLine {
  const line = {
    key: `${check.kind}:${check.hypothesis_id}`,
    text: `The hypothesis “${check.text}” has no question yet.`,
    read: `The hypotheses under ${nameOf(ctx, check.tactic)}`,
  };
  const list = ctx.list;
  if (!list) return settled(line, "open", null);
  const now = list.hypotheses.find((h) => h.id === check.hypothesis_id && h.state === "current");
  if (!now) return settled(line, "gone", "It has left the plan.");
  if (list.questions.some((q) => q.hypothesis_id === now.id && q.state === "current"))
    return settled(line, "done", "A question under it is on the plan now.");
  if (now.verdict !== "testing") return settled(line, "done", `It has been ${now.verdict} since.`);
  const dialog: PlanDialog = { kind: "question", under: { kind: "hypothesis", id: check.hypothesis_id } };
  return open(line, { label: addLabel(list.decides, "a question"), dialog });
}

/** Whether something on the plan works toward the requirement now: a hypothesis that supports it, or a question
 * under it. */
function workedToward(list: PlanList, requirement: string): boolean {
  return (
    list.hypotheses.some((h) => h.state === "current" && h.requirement_ids.includes(requirement)) ||
    list.questions.some((q) => q.state === "current" && q.requirement?.id === requirement)
  );
}

function requirementLine(
  ctx: CheckContext,
  check: Extract<PlanCoachCheck, { kind: "requirement_unsupported" }>,
): CheckLine {
  const place = ctx.requirements?.findIndex((r) => r.id === check.requirement_id) ?? -1;
  const line = {
    key: `${check.kind}:${check.requirement_id}`,
    text: `Nothing on the plan works toward requirement ${String((place < 0 ? check.position : place) + 1)}, “${check.text}”`,
    read: `What ${ctx.management} needs to know, and what sits under it`,
  };
  const now = ctx.requirements?.[place];
  if (!ctx.requirements || !ctx.list) return settled(line, "open", null);
  if (!now) return settled(line, "gone", "It is no longer on the list.");
  if (now.status !== "open") return settled(line, "done", `It has been ${now.status} since.`);
  if (workedToward(ctx.list, now.id)) return settled(line, "done", "Something on the plan works toward it now.");
  return open(line, hypothesisAct(ctx.list, { kind: "hypothesis", requirement: check.requirement_id }));
}

/** A check in the panel's words, with where it stands and what to do about it. */
export function checkLine(ctx: CheckContext, check: PlanCoachCheck): CheckLine {
  switch (check.kind) {
    case "tactic_reports":
    case "tactic_not_expected_reports":
      return tacticLine(ctx, check);
    case "assumption_untested":
      return assumptionLine(ctx, check);
    case "hypothesis_no_question":
      return hypothesisLine(ctx, check);
    case "requirement_unsupported":
      return requirementLine(ctx, check);
  }
}
