// The action catalog as an editable draft: copying, validating and the PUT body.
import type { ActionTypeRow } from "../data";
import { actionKey } from "../slug";

/** A blank row for "Add action"; the key is derived from the label when left empty. */
export const NEW_ACTION: Readonly<ActionTypeRow> = {
  key: "",
  label: "",
  platform: "",
  executor_group: "gold",
  target_kind: "",
  enabled: true,
  needs_customer_approval: false,
  contains_target: false,
};

/** Rows copied one level deep, so editing the draft never touches the cached server data. */
export function copyRows(rows: readonly ActionTypeRow[]): ActionTypeRow[] {
  return rows.map((r) => ({ ...r }));
}

/** Why the draft can't be saved, as a sentence for a toast, or null when it can. */
export function catalogProblem(rows: readonly ActionTypeRow[]): string | null {
  if (rows.some((r) => !r.label.trim() || !(r.key.trim() || r.label.trim()))) return "Every action needs a label";
  // compare the keys the server will store, so two blank keys whose labels slug alike are caught too
  const keysSeen = new Set<string>();
  for (const r of rows) {
    const k = actionKey(r.key.trim() || r.label);
    if (keysSeen.has(k)) return `Duplicate key ${k}: two actions would share it. Give one of them its own key.`;
    keysSeen.add(k);
  }
  return null;
}

/** The PUT /admin/action-types body: every row without its id, a blank key replaced by the label. */
export function catalogBody(rows: readonly ActionTypeRow[]): { items: Omit<ActionTypeRow, "id">[] } {
  return {
    items: rows.map((r) => ({
      key: r.key.trim() || r.label,
      label: r.label,
      platform: r.platform,
      executor_group: r.executor_group,
      target_kind: r.target_kind,
      enabled: r.enabled,
      needs_customer_approval: r.needs_customer_approval,
      contains_target: r.contains_target,
    })),
  };
}
