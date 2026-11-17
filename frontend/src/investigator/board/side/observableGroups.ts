// The Observables tab's filter and grouping.
import { groupOf, obsLabel } from "@shared/observables/labels";
import type { InvestigationObservable } from "@shared/types";

/** The flagged values: IOCs and IOC candidates. */
export function isFlagged(o: Pick<InvestigationObservable, "ioc">): boolean {
  return o.ioc === "yes" || o.ioc === "candidate";
}

function matches(o: InvestigationObservable, s: string): boolean {
  return !s || o.value.toLowerCase().includes(s) || obsLabel(o.type, o.subtype).toLowerCase().includes(s);
}

/** The observables matching the filter (value or type label; with `iocOnly`, flagged ones only),
 * grouped by kind in first-seen order. */
export function groupObservables(
  all: InvestigationObservable[],
  { q, iocOnly }: { q: string; iocOnly: boolean },
): [string, InvestigationObservable[]][] {
  const s = q.trim().toLowerCase();
  const m = new Map<string, InvestigationObservable[]>();
  for (const o of all) {
    if (!matches(o, s) || (iocOnly && !isFlagged(o))) continue;
    const g = groupOf(o.type);
    const list = m.get(g) ?? [];
    list.push(o);
    m.set(g, list);
  }
  return [...m.entries()];
}
