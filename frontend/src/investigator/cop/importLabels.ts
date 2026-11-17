// Labels and value helpers for the COP import dialog.
import { plural } from "@shared/format";
import type { DiffChange, DiffRow } from "../data";

/** Each group's heading. */
export const STATUS_TITLE: Record<DiffRow["status"], string> = {
  new: "New to your map",
  changed: "Changed since your last import",
  same: "Already up to date",
};

/** A system field's display name. */
export const FIELD_LABEL: Record<string, string> = {
  label: "Name",
  kind: "Kind",
  band: "Space",
  role: "Role",
  owner: "Owner",
  criticality: "Criticality",
};

/** A COP layer's display name. */
export const LAYER_LABEL: Record<string, string> = {
  baseline: "Baseline network",
  red_infra: "Adversary infrastructure",
  actor_ttps: "Actor TTPs",
};

/** The value in this release (`to` in the older shape). */
export const releasedOf = (c: DiffChange): unknown => (c.release !== undefined ? c.release : c.to);
/** The value at the last import (`from` in the older shape). */
export const previousOf = (c: DiffChange): unknown => (c.last_import !== undefined ? c.last_import : c.from);
/** The team changed this field since the last import. */
export const editedOf = (c: DiffChange): boolean => !!(c.locally_edited ?? c.local_edit);

/** A field value as shown in a change line; a dash for no value. The fields are text, so a
 * structured value (which never comes) is shown as JSON rather than "[object Object]". */
export function showValue(v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return JSON.stringify(v);
}

/** POST …/import's answer. */
export interface ImportResult {
  created: number;
  linked: number;
  updated: number;
  kept_local: number;
}

/** The toast after an import, or after marking the release imported (`r` is null then). */
export function importMessage(r: ImportResult | null): string {
  if (!r) return "Marked as imported; no system changed";
  const parts = [
    r.created && `${r.created} added`,
    r.linked && `${r.linked} linked to systems you had`,
    r.updated && `${r.updated} fields updated`,
    r.kept_local && `${plural(r.kept_local, "local edit")} kept`,
  ].filter(Boolean);
  return parts.length ? `Imported: ${parts.join(", ")}` : "Imported; nothing needed to change";
}
