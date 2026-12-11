// The coach's checks of a team's plan as the panel words them (SPEC 5), each with the one thing to do about it: the
// plan's own dialog, filled in. A check is kept as it was when the review was asked for; once what it is about has
// left the plan (or has a question waiting for approval), there is nothing to do from the panel, and it says why.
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

/** A check in words, and what the reader can do about it from the panel. */
export interface CheckLine {
  key: string;
  text: string;
  /** What of the plan the check read to find it. */
  read: string;
  /** The button: its words, and the dialog it opens; none when there is nothing to do from here. */
  act: { label: string; dialog: PlanDialog } | null;
  /** Why there is nothing to do from here, when the plan has moved on since the review. */
  note: string | null;
}

function nameOf(ctx: CheckContext, tactic: string): string {
  const known = ctx.list?.tactics.find((t) => t.id === tactic);
  return tacticName(known ?? { id: tactic, name: tactic.replace(/-/g, " ") });
}

/** "Add a hypothesis" for someone who decides, "Suggest a hypothesis" for anyone else, opening its dialog. */
function hypothesisAct(ctx: CheckContext, dialog: PlanDialog): CheckLine["act"] {
  return ctx.list ? { label: addLabel(ctx.list.decides), dialog } : null;
}

function tacticLine(ctx: CheckContext, check: PlanCoachCheck & { tactic: string; reports: number }): CheckLine {
  const name = nameOf(ctx, check.tactic);
  const reports = plural(check.reports, "TTP report");
  const unexpected = check.kind === "tactic_not_expected_reports";
  return {
    key: `${check.kind}:${check.tactic}`,
    text: unexpected
      ? `${name} is marked as not expected, and has ${reports}.`
      : `${name} has ${reports} and no hypothesis.`,
    read: unexpected ? `The TTP reports under ${name}, and why it isn't expected` : `The TTP reports under ${name}`,
    act: hypothesisAct(ctx, { kind: "hypothesis", tactic: check.tactic }),
    note: null,
  };
}

function assumptionLine(ctx: CheckContext, check: Extract<PlanCoachCheck, { kind: "assumption_untested" }>): CheckLine {
  const now = ctx.assumptions?.find((k) => k.id === check.known_id);
  const line = {
    key: `${check.kind}:${check.known_id}`,
    text: `Nothing on the plan tests the assumption “${check.text}”`,
    read: "What we know",
  };
  if (!now || !ctx.list) return { ...line, act: null, note: now || !ctx.assumptions ? null : "It has left the plan." };
  if (now.ruled_out) return { ...line, act: null, note: "It has been ruled out since." };
  if (now.question) return { ...line, act: null, note: "A question that tests it waits for approval." };
  const label = ctx.list.decides ? "Turn into a question" : "Suggest a question";
  return { ...line, act: { label, dialog: { kind: "question", tests: now } }, note: null };
}

function hypothesisLine(
  ctx: CheckContext,
  check: Extract<PlanCoachCheck, { kind: "hypothesis_no_question" }>,
): CheckLine {
  const on = ctx.list?.hypotheses.some((h) => h.id === check.hypothesis_id && h.state === "current");
  const line = {
    key: `${check.kind}:${check.hypothesis_id}`,
    text: `The hypothesis “${check.text}” has no question yet.`,
    read: `The hypotheses under ${nameOf(ctx, check.tactic)}`,
  };
  if (!ctx.list || !on) return { ...line, act: null, note: ctx.list ? "It has left the plan." : null };
  const dialog: PlanDialog = { kind: "question", under: { kind: "hypothesis", id: check.hypothesis_id } };
  return { ...line, act: { label: addLabel(ctx.list.decides, "a question"), dialog }, note: null };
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
  if (ctx.requirements && place < 0) return { ...line, act: null, note: "It is no longer on the list." };
  const dialog: PlanDialog = { kind: "hypothesis", requirement: check.requirement_id };
  return { ...line, act: ctx.requirements ? hypothesisAct(ctx, dialog) : null, note: null };
}

/** A check in the panel's words, with what to do about it. */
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
