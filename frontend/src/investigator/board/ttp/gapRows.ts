// A TTP report's gaps as "Before you submit" lists them: the live ones with their stored copies, which
// still block the submit, and the field each one points at.
import type { Gap, LiveGap, TTPReport } from "@shared/types";

/** A gap as the template computes it now, with its stored copy (which can be waived). */
export interface GapRow {
  g: LiveGap | Gap;
  stored?: Gap;
}

/** Waived, on its stored copy or on the gap as the template computes it now. */
export function isWaived(r: GapRow): boolean {
  return (r.stored?.waived ?? false) || r.g.waived;
}

/** Still blocks the submit: blocking and not waived. */
export function isOpen(r: GapRow): boolean {
  return r.g.blocking && !isWaived(r);
}

/** The live gaps with their stored copies, plus stored gaps the template no longer computes
 * (except version checks); open ones first. */
export function gapRows(t: Pick<TTPReport, "gaps" | "stored_gaps">): GapRow[] {
  const stored = new Map(t.stored_gaps.filter((g) => g.open).map((g) => [g.code, g]));
  const rows: GapRow[] = t.gaps.map((g) => ({ g, stored: stored.get(g.code) }));
  for (const s of t.stored_gaps)
    if (s.open && !t.gaps.some((g) => g.code === s.code) && s.source !== "version") rows.push({ g: s, stored: s });
  rows.sort((x, y) => Number(isOpen(y)) - Number(isOpen(x)));
  return rows;
}

/** Scroll to the gap's field: a core item (technique, tactic, actor, times, behavior,
 * confidence) or a template field, and put the cursor in it. */
export function focusField(g: LiveGap | Gap): void {
  if (g.target_type !== "field" || !g.target_id) return;
  const el = document.getElementById(
    g.code.startsWith("core_") ? `ttp-core-${g.target_id}` : `ttp-field-${g.target_id}`,
  );
  if (!el) return;
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  el.querySelector<HTMLElement>("input, select, textarea, button")?.focus({ preventScroll: true });
}
