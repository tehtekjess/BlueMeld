// The organization settings form as a draft: built from the server's row, checked, and turned
// into the PUT /admin/organization body.
import { DEFAULT_LABELS } from "@shared/labelSets";
import { LABEL_CONCEPTS, type AdminOrg } from "../data";

/** The form's values; numbers are kept as typed so a half-typed value can be shown and refused. */
export interface OrgDraft {
  name: string;
  labels: Record<string, string>;
  coach_mode: string;
  coach_mode_locked: boolean;
  model_policy: string;
  pii_redaction: boolean;
  retention_days: string;
  legal_hold: boolean;
  allow_restricted_html_export: boolean;
  local_accounts: boolean;
  next_steps_strip: boolean;
  intel_lead_approves_urgent: boolean;
  allow_self_approval: boolean;
  cluster_window: string;
  ioc_mode: string;
  network_model: string;
  /** What Management sees of the boards: reviewed | live. */
  management_view: string;
  /** The internal DNS suffixes, as typed: separated by commas, spaces or lines. */
  internal_domains: string;
  /** The coach's model answers per person, as typed; "0" is no limit, and empty the default. */
  coach_per_hour: string;
  coach_per_day: string;
  /** The model chosen per task; a task left out (or "") asks its default. */
  models: Record<string, string>;
  /** Whether the team sees why the question bank asked each question. */
  coach_show_reasons: boolean;
}

/** Set one field of the draft. */
export type SetDraft = <K extends keyof OrgDraft>(key: K, value: OrgDraft[K]) => void;

/** What every settings panel gets: the saved organization, the draft, and a way to change it. */
export interface OrgPanelProps {
  org: AdminOrg;
  draft: OrgDraft;
  set: SetDraft;
}

const WHOLE_NUMBER = /^\d+$/;
/** The coach's allowance when the server names none (an older server): its defaults and maxima. */
const ALLOWANCE = { per_hour: 10, per_day: 50, max_per_hour: 1000, max_per_day: 10000 };

/** A limit as the form shows it: the organization's, else empty (the default, which the box shows as its
 * placeholder), so a save of anything else doesn't fix the default as the organization's own. */
function limitText(value: number | null | undefined): string {
  return typeof value === "number" ? String(value) : "";
}

/** A limit as the PUT sends it: the number typed, or null for the default. */
function limitValue(typed: string): number | null {
  return typed.trim() ? Number(typed.trim()) : null;
}

/** The coach's allowance defaults and maxima, as the server names them. */
export function allowanceOf(org: AdminOrg): typeof ALLOWANCE {
  return org.options.coach_allowance ?? ALLOWANCE;
}

/** The model chosen per task, kept only where the server still offers both the task and the model (and a model is
 * chosen): its PUT refuses any other, so a choice it has dropped since would refuse every save. */
function offeredModels(models: Readonly<Record<string, string>>, options: AdminOrg["options"]): Record<string, string> {
  const tasks = new Set((options.model_tasks ?? []).map((t) => t.task));
  const offered = new Set((options.models ?? []).map((m) => m.id));
  return Object.fromEntries(Object.entries(models).filter(([task, model]) => tasks.has(task) && offered.has(model)));
}

/** The coach's allowance per person and the model per task, as the form shows them. */
function coachDraft(o: AdminOrg): Pick<OrgDraft, "coach_per_hour" | "coach_per_day" | "models" | "coach_show_reasons"> {
  return {
    coach_per_hour: limitText(o.settings.coach_model_per_hour),
    coach_per_day: limitText(o.settings.coach_model_per_day),
    models: offeredModels(o.settings.models ?? {}, o.options),
    coach_show_reasons: o.settings.coach_show_reasons === true,
  };
}

export function toDraft(o: AdminOrg): OrgDraft {
  const labels: Record<string, string> = {};
  for (const { key } of LABEL_CONCEPTS) labels[key] = o.labels_override[key] ?? "";
  const clusterWindow = o.settings.replay_cluster_window_s;
  return {
    name: o.name,
    labels,
    coach_mode: o.coach_mode,
    coach_mode_locked: o.coach_mode_locked,
    model_policy: o.model_policy,
    pii_redaction: o.pii_redaction,
    retention_days: o.retention_days ? String(o.retention_days) : "",
    legal_hold: o.legal_hold,
    allow_restricted_html_export: o.allow_restricted_html_export,
    local_accounts: o.local_accounts,
    next_steps_strip: o.next_steps_strip,
    intel_lead_approves_urgent: o.intel_lead_approves_urgent,
    allow_self_approval: o.allow_self_approval,
    cluster_window: clusterWindow === null || clusterWindow === undefined ? "" : String(clusterWindow),
    ioc_mode: o.settings.ioc_mode || "fusion_confirms",
    network_model: o.settings.network_model || "separate_enclaves",
    management_view: o.settings.management_view || "reviewed",
    internal_domains: (o.settings.internal_domains ?? []).join(", "),
    ...coachDraft(o),
  };
}

/** A map of the draft's (the labels, the models) after a reload: each key edited since `base` keeps the edit. */
function rebaseMap(
  draft: Record<string, string>,
  base: Record<string, string>,
  next: Record<string, string>,
): Record<string, string> {
  const merged = { ...next };
  for (const k of new Set([...Object.keys(draft), ...Object.keys(base)]))
    if ((draft[k] ?? "") !== (base[k] ?? "")) merged[k] = draft[k] ?? "";
  return merged;
}

/**
 * The draft after the settings it was measured against (`base`: as loaded, or as last sent) reload as `next`:
 * each setting (and each label) edited since `base` keeps the edit, and every other takes the fresh value. So a
 * refetch with someone else's change (the Intel cell pausing the coach) never drops an unsaved edit, and a save
 * never drops what was typed while it was in flight.
 */
export function rebaseDraft(draft: OrgDraft, base: OrgDraft, next: OrgDraft): OrgDraft {
  const merged: OrgDraft = {
    ...next,
    labels: rebaseMap(draft.labels, base.labels, next.labels),
    models: rebaseMap(draft.models, base.models, next.models),
  };
  for (const k of Object.keys(next) as (keyof OrgDraft)[])
    if (k !== "labels" && k !== "models" && draft[k] !== base[k]) Object.assign(merged, { [k]: draft[k] });
  return merged;
}

/** Without SSO, turning local accounts off would lock everyone out (the server refuses it too). */
export function localAccountsLocked(org: AdminOrg): boolean {
  return !org.oidc_configured && org.local_accounts;
}

/** Why the draft can't be saved, as a sentence for a toast, or null when it can. */
export function draftProblem(d: OrgDraft, org: AdminOrg): string | null {
  if (!d.local_accounts && localAccountsLocked(org))
    return "Local accounts can't be turned off: SSO (OIDC) is not configured on this server";
  const retention = d.retention_days.trim();
  if (retention && (!WHOLE_NUMBER.test(retention) || Number(retention) < 1))
    return "Retention must be a whole number of days";
  const cw = d.cluster_window.trim();
  if (cw && !WHOLE_NUMBER.test(cw)) return "Cluster window must be a whole number of seconds";
  return allowanceProblem(d, org);
}

/** Why the coach's allowance per person can't be saved, or null when it can. */
function allowanceProblem(d: OrgDraft, org: AdminOrg): string | null {
  const allowance = allowanceOf(org);
  for (const [typed, most, span] of [
    [d.coach_per_hour.trim(), allowance.max_per_hour, "hour"],
    [d.coach_per_day.trim(), allowance.max_per_day, "day"],
  ] as const)
    if (typed && (!WHOLE_NUMBER.test(typed) || Number(typed) > most))
      return `The coach's model answers per ${span} must be a whole number from 0 (no limit) to ${most}, or empty for the default`;
  return null;
}

/** The internal DNS suffixes typed in one box: separated by commas, spaces or lines (the server checks each). */
export function internalDomains(typed: string): string[] {
  return typed.split(/[\s,]+/).filter(Boolean);
}

/** The PUT body: only real label overrides, and a blank retention as `clear_retention`. */
export function draftBody(d: OrgDraft, org: AdminOrg): Record<string, unknown> {
  const labels: Record<string, string> = {};
  for (const [k, v] of Object.entries(d.labels)) if (v.trim() && v.trim() !== DEFAULT_LABELS[k]) labels[k] = v.trim();
  const retention = d.retention_days.trim();
  const cw = d.cluster_window.trim();
  return {
    name: d.name.trim() || org.name,
    labels,
    coach_mode: d.coach_mode,
    coach_mode_locked: d.coach_mode_locked,
    model_policy: d.model_policy,
    pii_redaction: d.pii_redaction,
    legal_hold: d.legal_hold,
    allow_restricted_html_export: d.allow_restricted_html_export,
    local_accounts: d.local_accounts,
    next_steps_strip: d.next_steps_strip,
    intel_lead_approves_urgent: d.intel_lead_approves_urgent,
    allow_self_approval: d.allow_self_approval,
    ...(retention ? { retention_days: Number(retention) } : { clear_retention: true }),
    settings: {
      replay_cluster_window_s: cw ? Number(cw) : null,
      ioc_mode: d.ioc_mode,
      network_model: d.network_model,
      management_view: d.management_view,
      internal_domains: internalDomains(d.internal_domains),
      coach_model_per_hour: limitValue(d.coach_per_hour),
      coach_model_per_day: limitValue(d.coach_per_day),
      models: offeredModels(d.models, org.options),
      coach_show_reasons: d.coach_show_reasons,
    },
  };
}
