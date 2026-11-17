// The step-by-step TTP report: its steps, the step each template field and gap belongs to, and the
// steps a report has (Details only when its template asks for text, choice or number values).
import type { FieldKind, FormField, LiveGap, TTPReport } from "@shared/types";
import { gapRows, isOpen } from "./gapRows";

export const STEPS = ["technique", "what", "where", "proof", "details", "who", "check"] as const;
export type StepKey = (typeof STEPS)[number];

export const STEP_TITLE: Readonly<Record<StepKey, string>> = {
  technique: "Technique",
  what: "What happened",
  where: "Where",
  proof: "Proof",
  details: "Details",
  who: "Who and how sure",
  check: "Check and submit",
};

/** The step of each core item, by the field its gap points at (backend `ttp/form.py` CORE_ITEMS), and
 * of the report's own fields that have no gap (title, last seen). steps.test.ts checks every core item has a
 * step here, from `core_item_vectors.json` (a copy of CORE_ITEMS that the backend's tests check). */
const CORE_STEP: Readonly<Partial<Record<string, StepKey>>> = {
  attack_id: "technique",
  tactic: "technique",
  title: "what",
  behavior: "what",
  first_seen: "what",
  last_seen: "what",
  threat_actor_id: "who",
  confidence: "who",
};

/** The step of each kind of template field. */
const KIND_STEP: Readonly<Record<FieldKind, StepKey>> = {
  system: "where",
  observable: "proof",
  evidence: "proof",
  event: "proof",
  support: "proof",
  text: "details",
  enum: "details",
  number: "details",
};

/** The step a template field is filled in. */
export function fieldStep(f: Pick<FormField, "kind">): StepKey {
  return KIND_STEP[f.kind];
}

/** The report's steps, in order: all seven, less Details when no template field belongs there. */
export function stepsOf(t: Pick<TTPReport, "fields">): StepKey[] {
  const details = t.fields.some((f) => fieldStep(f) === "details");
  return STEPS.filter((s) => s !== "details" || details);
}

/** The step a gap is fixed in: its core item's or template field's step (a one-of group's gap points
 * at its first field). A gap that points at no field (a version check, the coach) is for the last step. */
export function stepOfGap(
  g: Pick<LiveGap, "code" | "target_type" | "target_id">,
  fields: readonly Pick<FormField, "key" | "kind">[],
): StepKey {
  if (g.target_type !== "field" || !g.target_id) return "check";
  const key = g.target_id;
  if (g.code.startsWith("core_")) return CORE_STEP[key] ?? "check";
  const f = fields.find((x) => x.key === key);
  return f ? fieldStep(f) : "check";
}

/** How many open gaps (blocking, not waived: what "Before you submit" counts) each step has. */
export function openGapsByStep(t: Pick<TTPReport, "gaps" | "stored_gaps" | "fields">): Record<StepKey, number> {
  const counts: Record<StepKey, number> = { technique: 0, what: 0, where: 0, proof: 0, details: 0, who: 0, check: 0 };
  for (const r of gapRows(t)) if (isOpen(r)) counts[stepOfGap(r.g, t.fields)] += 1;
  return counts;
}

/** Where the steps open: the first step with an open gap, else the first step. */
export function firstOpenStep(t: Pick<TTPReport, "gaps" | "stored_gaps" | "fields">): StepKey {
  const open = openGapsByStep(t);
  return stepsOf(t).find((s) => open[s] > 0) ?? "technique";
}

/** `step` when the report has it; otherwise (Details, once the template has no field for it) the next
 * step it has. */
export function shownStep(step: StepKey, steps: readonly StepKey[]): StepKey {
  if (steps.includes(step)) return step;
  return STEPS.slice(STEPS.indexOf(step)).find((s) => steps.includes(s)) ?? "check";
}

/** The steps before and after `step`, or null at either end. */
export function neighbours(step: StepKey, steps: readonly StepKey[]): { prev: StepKey | null; next: StepKey | null } {
  const i = steps.indexOf(step);
  return { prev: steps[i - 1] ?? null, next: steps[i + 1] ?? null };
}
