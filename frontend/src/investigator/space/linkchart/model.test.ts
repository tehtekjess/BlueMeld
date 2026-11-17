import { describe, expect, it } from "vitest";
import type { ChartData } from "@shared/types";
import { chartDays } from "./days";
import { buildView, MIN_FOLD_MEMBERS, type ViewSettings } from "./model";

const board = (id: string, number: number, status = "open", opened = "2026-09-21T10:00:00Z") => ({
  id,
  number,
  title: `Board ${number}`,
  status,
  origin: "observation",
  opened_at: opened,
  opened_by: "Alice Hunter",
  last_activity_at: opened,
  closed_at: null,
  theory: `Theory ${number}`,
  theory_source: "hypothesis" as const,
  confidence: "medium" as const,
  ttps: [],
  iocs_here: [],
});
const obs = (id: string, value: string) => ({
  id,
  type: "ip",
  subtype: null,
  value,
  ioc: "yes" as const,
  first_seen: "2026-09-21T10:00:00Z",
  boards: 2,
});

function data(): ChartData {
  return {
    at: null,
    range: { first: "2026-09-21T10:00:00Z", last: null },
    boards: [
      board("b1", 1),
      board("b2", 2, "open", "2026-09-24T10:00:00Z"),
      board("b3", 3),
      board("b4", 4),
      board("b5", 5, "closed"),
    ],
    observables: [obs("o1", "203.0.113.44"), obs("o2", "d.ortiz")],
    edges: [
      { board: "b1", observable: "o1", role: "connection destination", since: null },
      { board: "b2", observable: "o1", role: "connection destination", since: "2026-09-24T10:00:00Z" },
      { board: "b3", observable: "o2", role: "account used", since: null },
      { board: "b4", observable: "o2", role: "tagged", since: null },
    ],
    relations: [],
    links: [],
    suggestions: [{ id: "sug:b4:o1", investigation_id: "b4", observable_id: "o1", card_id: "c1", reason: "mentioned" }],
    ioc_candidates: [],
    groups: [
      {
        id: "cmp_a",
        board_ids: ["b1", "b2"],
        observable_ids: ["o1"],
        campaign_id: "cmp_a",
        also: [],
        closed: false,
        new_since_closed: [],
      },
      {
        id: "grp:b3",
        board_ids: ["b3", "b4"],
        observable_ids: ["o2"],
        campaign_id: null,
        also: [],
        closed: false,
        new_since_closed: [],
      },
    ],
    campaigns: [
      {
        id: "cmp_a",
        name: "Invoice lure",
        confidence: "likely",
        threat_actor: null,
        threat_actor_id: null,
        status: "open",
        closed_at: null,
        board_ids: ["b1", "b2"],
        theory_mode: "ai",
        theory_text: "",
        draft: { text: "", board_ids: [], at: null, source: null, pending: false },
        created_by: { name: "Lee", cell: "team" },
        theory_by: null,
        created_at: null,
        updated_at: null,
      },
    ],
    questions: { "campaign:cmp_a": { open: 2, total: 3 }, "investigation:b3": { open: 1, total: 1 } },
    positions: {},
  };
}

const base: ViewSettings = {
  scope: "working",
  collapsed: new Set(),
  focus: null,
  showSuggestions: true,
  newSince: null,
  budget: 150,
};
const ids = (v: ReturnType<typeof buildView>) => v.nodes.map((n) => n.id).sort();

/** `d` with `count` more observables in group `groupId`, each on its first board: a group big enough to fold. */
function grown(d: ChartData, groupId: string, count: number): ChartData {
  const g = d.groups.find((x) => x.id === groupId)!;
  const extra = Array.from({ length: count }, (_, i) => obs(`${groupId}_o${i}`, `10.9.${i}.1`));
  return {
    ...d,
    observables: [...d.observables, ...extra],
    edges: [
      ...d.edges,
      ...extra.map((o) => ({ board: g.board_ids[0]!, observable: o.id, role: "tagged", since: null })),
    ],
    groups: d.groups.map((x) =>
      x.id === groupId ? { ...x, observable_ids: [...x.observable_ids, ...extra.map((o) => o.id)] } : x,
    ),
  };
}

describe("link chart view", () => {
  it("keeps a closed board that links to nothing out of the working set", () => {
    const v = buildView(data(), base);
    expect(ids(v)).toEqual(["b1", "b2", "b3", "b4", "o1", "o2"]);
    expect(v.trimmed.boards.map((b) => b.id)).toEqual(["b5"]);
    expect(ids(buildView(data(), { ...base, scope: "all" }))).toContain("b5");
    expect(v.groups.find((g) => g.id === "cmp_a")!.name).toBe("Invoice lure");
    expect(v.groups.find((g) => g.id === "grp:b3")!.name).toBe("Unnamed group");
  });

  it("collapses a group into one node and reattaches outside links to it", () => {
    const v = buildView(data(), { ...base, collapsed: new Set(["cmp_a"]) });
    expect(ids(v)).toEqual(["b3", "b4", "cmp_a", "o2"]);
    const sugg = v.edges.find((e) => e.kind === "sugg")!;
    expect([sugg.a, sugg.b]).toEqual(["b4", "cmp_a"]);
    expect(v.nodes.find((n) => n.id === "cmp_a")!.questions).toEqual({ open: 2, total: 3 });
  });

  it("hides a closed campaign in the working set unless new boards joined it", () => {
    const d = data();
    const [campaign] = d.groups;
    if (!campaign) throw new Error("the test chart has no group");
    campaign.closed = true;
    expect(buildView(d, base).trimmed.groups.map((g) => g.id)).toEqual(["cmp_a"]);
    expect(ids(buildView(d, base))).not.toContain("b1");
    campaign.new_since_closed = ["b2"];
    const v = buildView(d, base);
    expect(v.nodes.find((n) => n.id === "cmp_a")?.kind).toBe("group");
    expect(v.nodes.find((n) => n.id === "cmp_a")?.isNew).toBe(true);
  });

  it("focuses on an item and what is within two steps", () => {
    const v = buildView(data(), { ...base, focus: { kind: "board", id: "b3" } });
    expect(ids(v)).toEqual(["b3", "b4", "o2"]);
    expect(v.focusHidden).toBe(2); // b1 and b2
    // from #4, its suggested link reaches the invoice boards too
    expect(ids(buildView(data(), { ...base, focus: { kind: "board", id: "b4" } }))).toEqual([
      "b1",
      "b2",
      "b3",
      "b4",
      "o1",
      "o2",
    ]);
    expect(ids(buildView(data(), { ...base, showSuggestions: false, focus: { kind: "board", id: "b4" } }))).toEqual([
      "b3",
      "b4",
      "o2",
    ]);
  });

  it("collapses the largest groups when the chart is over budget", () => {
    const d = grown(grown(data(), "cmp_a", 10), "grp:b3", 6);
    const v = buildView(d, { ...base, budget: 5 });
    expect(v.autoCollapsed).toEqual(["cmp_a", "grp:b3"]);
    expect(v.nodes.length).toBeLessThanOrEqual(5);
  });

  it("never folds a small group to meet the budget: it would hide more than it saves", () => {
    const d = grown(data(), "cmp_a", MIN_FOLD_MEMBERS);
    const v = buildView(d, { ...base, budget: 5 });
    expect(v.autoCollapsed).toEqual(["cmp_a"]); // the group of two boards and one observable stays open
    expect(ids(v)).toEqual(expect.arrayContaining(["b3", "b4", "o2"]));
    expect(buildView(data(), { ...base, budget: 1 }).autoCollapsed).toEqual([]);
  });

  it("keeps a group the viewer expanded open over the budget (regression: it could not be expanded)", () => {
    const d = grown(grown(data(), "cmp_a", 10), "grp:b3", 6);
    const v = buildView(d, { ...base, budget: 5, expanded: new Set(["cmp_a"]) });
    expect(v.autoCollapsed).not.toContain("cmp_a");
    expect(v.groups.find((g) => g.id === "cmp_a")!.collapsed).toBe(false);
    expect(ids(v)).toEqual(expect.arrayContaining(["b1", "b2", "o1"]));
    expect(v.autoCollapsed).toEqual(["grp:b3"]); // the budget takes the next group instead
  });

  it("weighs a focus against the budget after it has hidden what is far away", () => {
    const d = grown(grown(data(), "cmp_a", 10), "grp:b3", 6);
    const v = buildView(d, { ...base, budget: 12, showSuggestions: false, focus: { kind: "board", id: "b3" } });
    expect(v.autoCollapsed).toEqual([]);
    expect(ids(v)).toEqual(expect.arrayContaining(["b3", "b4", "o2"]));
  });

  it("focuses on a board folded into a collapsed group from the group's card", () => {
    const v = buildView(data(), { ...base, collapsed: new Set(["cmp_a"]), focus: { kind: "board", id: "b1" } });
    // two steps from the card: #4 (its suggested link to 203.0.113.44, now on the card) and #4's account
    expect(ids(v)).toEqual(["b4", "cmp_a", "o2"]);
  });

  it("marks what is new since the last visit", () => {
    const v = buildView(data(), { ...base, newSince: "2026-09-23T00:00:00Z" });
    expect(v.nodes.filter((n) => n.isNew).map((n) => n.id)).toEqual(["b2"]);
    expect(v.edges.filter((e) => e.isNew).map((e) => e.id)).toEqual(["e:b2:o1"]);
  });

  it("lists every day from the first board to today", () => {
    expect(chartDays("2026-09-21T10:00:00Z", new Date("2026-09-24T08:00:00Z"))).toEqual([
      "2026-09-21",
      "2026-09-22",
      "2026-09-23",
      "2026-09-24",
    ]);
  });
});
