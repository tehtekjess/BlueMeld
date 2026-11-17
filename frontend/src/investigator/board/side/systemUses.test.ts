import { describe, expect, it } from "vitest";
import { systemUses } from "./systemUses";
import recordedEvents from "../../../test/fixtures/api/investigation-events.json";
import recordedObservables from "../../../test/fixtures/api/investigation-observables.json";
import recordedSystems from "../../../test/fixtures/api/workspace-systems.json";
import recordedReport from "../../../test/fixtures/api/ttp-report.json";
import type { InvestigationObservable, System, TimelineEvent, TTPReport } from "@shared/types";

const events = recordedEvents as unknown as TimelineEvent[];
const observables = recordedObservables as unknown as InvestigationObservable[];
const systems = recordedSystems as unknown as System[];
const report = recordedReport as unknown as TTPReport;

/** An event between two endpoints (both from the recordings). */
const routed = events.find((e) => e.source && e.target)!;
const source = routed.source!;
const target = routed.target!;
/** An observable that names a system. */
const naming = observables.find((o) => o.system)!;
const reportSystem = report.systems[0]!;

describe("systemUses: the Systems tab's rows", () => {
  it("counts an event on both its endpoints", () => {
    const rows = systemUses({ systems: [], events: [routed, routed], observables: [], reports: [] });

    expect(rows.map((r) => [r.label, r.events])).toEqual([
      [source.label, 2],
      [target.label, 2],
    ]);
  });

  it("lists the values of the observables that name a system", () => {
    const rows = systemUses({ systems: [], events: [], observables: [naming, naming], reports: [] });

    expect(rows).toEqual([
      expect.objectContaining({ id: naming.system!.id, observables: [naming.value, naming.value], events: 0 }),
    ]);
  });

  it("lists each TTP report once per system, and skips reports still loading", () => {
    const twice = { ...report, systems: [reportSystem, reportSystem] };

    const rows = systemUses({ systems: [], events: [], observables: [], reports: [twice, undefined] });

    expect(rows).toEqual([expect.objectContaining({ id: reportSystem.system_id, ttps: [report.key] })]);
  });

  it("takes the workspace's current label, band and kind over the reference's", () => {
    const current = systems.find((s) => s.id === target.system_id)!;
    const renamed = { ...current, label: "MAIL-01 (renamed)", band: "red" as const, kind: "vm" };
    const stale = { ...routed, source: null };

    const rows = systemUses({ systems: [renamed], events: [stale], observables: [], reports: [] });

    expect(rows).toEqual([
      expect.objectContaining({ id: target.system_id, label: "MAIL-01 (renamed)", band: "red", kind: "vm" }),
    ]);
  });

  it("falls back to grey and no kind for a system known only by an observable", () => {
    const rows = systemUses({ systems: [], events: [], observables: [naming], reports: [] });

    expect(rows).toEqual([expect.objectContaining({ label: naming.system!.label, band: "grey", kind: "" })]);
  });

  it("puts the busiest systems first: by events, then TTP reports, then name", () => {
    const hostOnly = { ...routed, source: null };
    const byName = { ...naming, system: { id: "sys_a", label: "A-HOST" } };

    const rows = systemUses({
      systems: [],
      events: [routed, hostOnly],
      observables: [naming, byName],
      reports: [report],
    });

    expect(rows.map((r) => r.label)).toEqual([
      target.label,
      source.label,
      reportSystem.label,
      "A-HOST",
      naming.system!.label,
    ]);
  });

  it("is empty when the board touches no system", () => {
    expect(systemUses({ systems, events: [], observables: [], reports: [] })).toEqual([]);
  });
});
