// The review pipeline as an editable list of stages: the edits, the checks, and the PUT body.
import type { Stage } from "../data";

/** The Management stage "Add … stage" appends; it always approves action requests. */
export const MANAGEMENT_STAGE: Readonly<Stage> = {
  key: "management",
  label: "Management",
  kind: "internal",
  owner_role: "management",
  service_client_id: null,
  may_approve_actions: true,
};

/** A stage as the server takes it in PUT /admin/pipeline (no id or position). */
export function stripStage(s: Stage): Omit<Stage, "id" | "position"> {
  return {
    key: s.key,
    label: s.label,
    kind: s.kind,
    owner_role: s.owner_role,
    service_client_id: s.service_client_id,
    may_approve_actions: s.may_approve_actions,
  };
}

/** The stages with stage `i` moved one place up (-1) or down (1), or null when it can't move.
 * Nothing moves above stage 1: the Intel cell always reviews first. */
export function movedStage(stages: readonly Stage[], i: number, dir: -1 | 1): Stage[] | null {
  const j = i + dir;
  const here = stages[i];
  const there = stages[j];
  if (j < 1 || !here || !there) return null;
  const next = [...stages];
  next[i] = there;
  next[j] = here;
  return next;
}

/** The stages with a new external stage inserted before Management (or at the end), using `clientId`. */
export function withExternalStage(stages: readonly Stage[], clientId: string | null): Stage[] {
  const n = stages.filter((s) => s.kind === "external").length + 1;
  const stage: Stage = {
    key: n === 1 ? "judging" : `external_${n}`,
    label: n === 1 ? "Judging" : `External stage ${n}`,
    kind: "external",
    owner_role: null,
    service_client_id: clientId,
    may_approve_actions: false,
  };
  const mgmtIdx = stages.findIndex((s) => s.owner_role === "management");
  const next = [...stages];
  next.splice(mgmtIdx >= 0 ? mgmtIdx : next.length, 0, stage);
  return next;
}

/** Why the pipeline can't be saved, one sentence per problem; empty when it can. */
export function pipelineErrors(stages: readonly Stage[], mgmtLabel: string): string[] {
  const errs: string[] = [];
  const seen = new Set<string>();
  stages.forEach((s, i) => {
    if (!s.key) errs.push(`Stage ${i + 1} needs a key`);
    if (seen.has(s.key)) errs.push(`Duplicate key "${s.key}"`);
    seen.add(s.key);
    if (s.kind === "external" && !s.service_client_id) errs.push(`External stage "${s.label}" needs a service account`);
    if (s.owner_role === "management" && i !== stages.length - 1) errs.push(`${mgmtLabel} must be the last stage`);
  });
  return errs;
}

/** An internal stage shows the organization's label for its cell; an external one its own label. */
export function stageDisplayLabel(s: Stage, labels: Record<string, string>): string | undefined {
  if (s.kind === "internal" && s.key === "intel") return labels.intel_cell;
  if (s.kind === "internal" && s.key === "management") return labels.management;
  return s.label;
}
