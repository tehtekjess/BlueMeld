// Which systems a board touches, and how: the rows of the Systems tab.
import type { Band, InvestigationObservable, System, TimelineEvent, TTPReport } from "@shared/types";

/** A system the board touches: its events, the observables that name it, its TTP reports. */
export interface SystemUse {
  id: string;
  label: string;
  band: Band;
  kind: string;
  events: number;
  observables: string[];
  ttps: string[];
}

export interface SystemUseSources {
  /** The workspace's systems: their current label, band and kind win over the references'. */
  systems: System[];
  events: TimelineEvent[];
  observables: InvestigationObservable[];
  /** The board's TTP reports (undefined while one is loading). */
  reports: (TTPReport | undefined)[];
}

interface SystemRef {
  id: string;
  label: string;
  band?: Band;
  kind?: string;
}

/** The uses by system id, created on first reference. */
class Uses {
  private readonly m = new Map<string, SystemUse>();

  constructor(private readonly byId: Map<string, System>) {}

  of(ref: SystemRef): SystemUse {
    const found = this.m.get(ref.id);
    if (found) return found;
    const s = this.byId.get(ref.id);
    const u: SystemUse = {
      id: ref.id,
      label: s?.label || ref.label,
      band: s?.band || ref.band || "grey",
      kind: s?.kind || ref.kind || "",
      events: 0,
      observables: [],
      ttps: [],
    };
    this.m.set(ref.id, u);
    return u;
  }

  values(): SystemUse[] {
    return [...this.m.values()];
  }
}

function addReport(uses: Uses, t: TTPReport): void {
  for (const s of t.systems) {
    const u = uses.of({ id: s.system_id, label: s.label, band: s.band, kind: s.kind });
    if (!u.ttps.includes(t.key)) u.ttps.push(t.key);
  }
}

/** Systems this board touches, the busiest first: event endpoints, observables that name a
 * system, and the systems on its TTP reports. */
export function systemUses({ systems, events, observables, reports }: SystemUseSources): SystemUse[] {
  const uses = new Uses(new Map(systems.map((s) => [s.id, s])));
  for (const e of events)
    for (const r of [e.source, e.target])
      if (r) uses.of({ id: r.system_id, label: r.label, band: r.band, kind: r.kind }).events++;
  for (const o of observables)
    if (o.system) uses.of({ id: o.system.id, label: o.system.label }).observables.push(o.value);
  for (const t of reports) if (t) addReport(uses, t);
  return uses
    .values()
    .sort((a, b) => b.events - a.events || b.ttps.length - a.ttps.length || a.label.localeCompare(b.label));
}
