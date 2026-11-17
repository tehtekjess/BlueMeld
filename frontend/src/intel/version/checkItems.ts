// The version check's items: which to list, where each goes, and which still block a forward.
import type { DraftGap } from "@shared/types";

/** What identifies a check item: its code and target. Unlike the id (null until a save stores the
 * item), it is unique and stays the same across saves, so React keys never collide. */
export function gapKey(g: DraftGap): string {
  return `${g.code}:${g.target_id || ""}`;
}

/** The items to list: open ones only, each once (an old race could store an item twice). */
export function openItems(check: DraftGap[]): DraftGap[] {
  const seen = new Set<string>();
  return check.filter((g) => g.open && !seen.has(gapKey(g)) && !!seen.add(gapKey(g)));
}

/** The check, sorted for display. The badge counts and the panel lists the same items. */
export interface CheckSummary {
  /** Open items, each once. */
  check: DraftGap[];
  /** Items by the event or observable they are about. */
  byTarget: Map<string, DraftGap[]>;
  /** Items that still block a forward. */
  blocking: DraftGap[];
  /** Items about no particular target (text, TLP, change note). */
  general: DraftGap[];
  /** Items about an observable (IOC vetting). */
  observables: DraftGap[];
  /** How many items are about events (they are shown inline on the events). */
  onEvents: number;
}

/** Sort the draft's check items for the page. */
export function summarizeCheck(draftCheck: DraftGap[]): CheckSummary {
  const check = openItems(draftCheck);
  const byTarget = new Map<string, DraftGap[]>();
  for (const g of check) if (g.target_id) byTarget.set(g.target_id, [...(byTarget.get(g.target_id) ?? []), g]);
  return {
    check,
    byTarget,
    blocking: check.filter((g) => g.blocking && !(g.waived && g.waivable)),
    general: check.filter((g) => !g.target_id),
    observables: check.filter((g) => g.target_type === "observable"),
    onEvents: check.filter((g) => g.target_type === "event").length,
  };
}
