import { describe, expect, it, vi } from "vitest";
import { nth } from "../../../test/render";
import type { SimNode } from "./chartTypes";
import { boardNo, everything, namedGroup, obsByValue, recordedChart, unnamedGroup } from "./chartTestKit";
import { LAYOUT, SHELF } from "./geometry";
import { ChartLayout, isPinned, layoutPlan, pinnedAt, slotsFor } from "./layout";
import { buildView, type ViewSettings } from "./model";

const node = (o: Partial<SimNode>): SimNode => ({
  id: "n",
  kind: "board",
  slot: { x: 0, y: 0 },
  loose: false,
  w: 0,
  h: 0,
  ...o,
});

/** The recorded chart with `count` more open boards that connect to nothing (numbered from 6). */
function withLooseBoards(count: number) {
  const data = recordedChart();
  const extra = Array.from({ length: count }, (_, i) => ({ ...boardNo(data, 5), id: `inv_loose_${i}`, number: 6 + i }));
  return { ...data, boards: [...data.boards, ...extra] };
}

function viewOf(settings: Partial<ViewSettings> = {}) {
  return buildView(recordedChart(), { ...everything, ...settings });
}

/** A layout with the recorded chart synced and settled. */
function settled(settings: Partial<ViewSettings> = {}, pins = {}) {
  const view = viewOf(settings);
  const layout = new ChartLayout(vi.fn());
  layout.sync(view, pins);
  layout.run(view, false, vi.fn());
  return { layout, view };
}

describe("pins", () => {
  it.each([
    ["a node nobody pinned", node({}), false],
    ["a node released (null)", node({ fx: null, fy: null }), false],
    ["a node pinned at the origin", node({ fx: 0, fy: 0 }), true],
    ["a pinned node", node({ fx: 120, fy: -40 }), true],
  ])("knows %s", (_case, n, pinned) => {
    expect(isPinned(n)).toBe(pinned);
  });

  it.each([
    ["a free node", node({}), null],
    ["a node pinned at the origin", node({ fx: 0, fy: 0 }), { x: 0, y: 0 }],
    ["a pinned node", node({ fx: 120, fy: -40 }), { x: 120, y: -40 }],
    ["a node fixed on one axis only", node({ fx: 120, fy: null }), null],
  ])("says where %s is fixed", (_case, n, expected) => {
    expect(pinnedAt(n)).toEqual(expected);
  });
});

describe("slots", () => {
  it("pulls each expanded group's members to one area, the group with most boards first", () => {
    const data = recordedChart();
    const slots = slotsFor(viewOf());

    const campaign = namedGroup(data);
    const unnamed = unnamedGroup(data);
    const first = slots.get(nth(campaign.board_ids, 0))!;
    const second = slots.get(nth(unnamed.board_ids, 0))!;
    expect(slots.get(nth(campaign.observable_ids, 0))).toEqual(first);
    expect(slots.get(nth(unnamed.observable_ids, 0))).toEqual(second);
    expect(second).not.toEqual(first);
    // reading order: to the right on the same row, or on a row further down
    expect(second.y > first.y || (second.y === first.y && second.x > first.x)).toBe(true);
  });

  it("gives a big group a bigger cell, so it doesn't spill over its neighbours", () => {
    const data = recordedChart();
    const unnamed = unnamedGroup(data);
    const extra = Array.from({ length: 40 }, (_, i) => ({
      ...obsByValue(data, "d.ortiz"),
      id: `obs_x${i}`,
      value: `x${i}`,
    }));
    const big = {
      ...data,
      observables: [...data.observables, ...extra],
      groups: data.groups.map((g) =>
        g.id === unnamed.id ? { ...g, observable_ids: [...g.observable_ids, ...extra.map((o) => o.id)] } : g,
      ),
    };
    const campaign = namedGroup(data);

    const before = slotsFor(viewOf());
    const after = slotsFor(buildView(big, everything));

    // the campaign keeps the most boards, so it stays first, but the unnamed group's cell grew
    const gap = (slots: Map<string, { x: number; y: number }>): number => {
      const a = slots.get(nth(campaign.board_ids, 0))!;
      const b = slots.get(nth(unnamed.board_ids, 0))!;
      return Math.hypot(b.x - a.x, b.y - a.y);
    };
    expect(gap(after)).toBeGreaterThan(gap(before));
    expect(LAYOUT.cellPerMember * Math.sqrt(44)).toBeGreaterThan(LAYOUT.minCell);
  });

  it("gives a collapsed group one slot of its own", () => {
    const data = recordedChart();
    const campaign = namedGroup(data);

    const slots = slotsFor(viewOf({ collapsed: new Set([campaign.id]) }));

    expect(slots.has(campaign.id)).toBe(true);
    expect(slots.has(nth(campaign.board_ids, 0))).toBe(false);
  });

  it("puts what connects to nothing on a shelf under the groups, in rows by board number", () => {
    const view = buildView(withLooseBoards(4), everything);

    const { slots, loose, shelf } = layoutPlan(view);

    const ids = ["inv_loose_0", "inv_loose_1", "inv_loose_2", "inv_loose_3"];
    expect([...loose]).toEqual(ids);
    const places = ids.map((id) => slots.get(id)!);
    expect(places[1]!.x - places[0]!.x).toBe(SHELF.colWidth);
    // under every group's slot, inside the frame
    const grouped = [...slots].filter(([id]) => !loose.has(id)).map(([, at]) => at.y);
    expect(shelf!.y).toBeGreaterThan(Math.max(...grouped));
    for (const at of places) {
      expect(at.y).toBeGreaterThan(shelf!.y);
      expect(at.y).toBeLessThan(shelf!.y + shelf!.height);
    }
    expect(shelf).toMatchObject({ boards: 4, observables: 0 });
  });

  it("wraps a long shelf into rows as wide as its frame", () => {
    const view = buildView(withLooseBoards(12), everything);

    const { slots, shelf } = layoutPlan(view);

    const perRow = (shelf!.width - 2 * SHELF.padding) / SHELF.colWidth;
    const row = (n: number): number => slots.get(`inv_loose_${n}`)!.y;
    expect(perRow).toBeGreaterThan(1);
    expect(row(perRow - 1)).toBe(row(0));
    expect(row(perRow)).toBe(row(0) + SHELF.rowHeight);
  });

  it("makes a shelf of many boards square-ish when the grid is narrow", () => {
    const data = recordedChart();
    const extra = Array.from({ length: 36 }, (_, i) => ({ ...boardNo(data, 5), id: `inv_more_${i}`, number: 6 + i }));
    const view = buildView({ ...data, boards: [...data.boards, ...extra], groups: [], campaigns: [] }, everything);

    const { shelf } = layoutPlan(view);

    // 41 boards and the observables: seven a row, not one board a row under an empty grid
    const across = (shelf!.width - 2 * SHELF.padding) / SHELF.colWidth;
    expect(across).toBeGreaterThanOrEqual(7);
    expect(shelf!.height).toBeLessThan(shelf!.width * 2);
  });

  it("puts every board on the shelf when there are no groups, and has no shelf when everything connects", () => {
    const data = recordedChart();
    const loose = layoutPlan(buildView({ ...data, groups: [], campaigns: [] }, everything));
    expect(loose.shelf).toMatchObject({ boards: 5, y: 0 });

    const connected = buildView(data, { ...everything, scope: "working" });
    expect(layoutPlan(connected).shelf).toBeNull();
  });
});

describe("chart layout", () => {
  it("settles at once and then draws, for the first view", () => {
    const view = viewOf();
    const layout = new ChartLayout(vi.fn());
    const onSettled = vi.fn();
    layout.sync(view, {});

    layout.run(view, false, onSettled);

    expect(onSettled).toHaveBeenCalledOnce();
    expect([...layout.nodes.keys()].sort()).toEqual(view.nodes.map((n) => n.id).sort());
  });

  it("starts each node in the same place every time", () => {
    const a = new ChartLayout(vi.fn());
    const b = new ChartLayout(vi.fn());

    a.sync(viewOf(), {});
    b.sync(viewOf(), {});

    expect([...a.nodes.values()].map((n) => [n.x, n.y])).toEqual([...b.nodes.values()].map((n) => [n.x, n.y]));
  });

  it("keeps a pinned node where someone put it", () => {
    const board = boardNo(recordedChart(), 1);

    const { layout } = settled({}, { [board.id]: { x: 400, y: -250 } });

    const n = layout.nodes.get(board.id)!;
    expect([n.x, n.y]).toEqual([400, -250]);
    expect(isPinned(n)).toBe(true);
  });

  it("lets a node go when its pin is gone from the next view", () => {
    const board = boardNo(recordedChart(), 1);
    const { layout, view } = settled({}, { [board.id]: { x: 400, y: -250 } });

    layout.sync(view, {});

    expect(isPinned(layout.nodes.get(board.id)!)).toBe(false);
  });

  it("releases a pin", () => {
    const board = boardNo(recordedChart(), 1);
    const { layout } = settled({}, { [board.id]: { x: 400, y: -250 } });
    const n = layout.nodes.get(board.id)!;

    layout.unpin(n);

    expect(pinnedAt(n)).toBeNull();
  });

  it("drops the nodes a new view no longer draws", () => {
    const data = recordedChart();
    const campaign = namedGroup(data);
    const { layout } = settled();

    layout.sync(viewOf({ collapsed: new Set([campaign.id]) }), {});

    expect(layout.nodes.has(nth(campaign.board_ids, 0))).toBe(false);
    expect(layout.nodes.has(campaign.id)).toBe(true);
  });

  it("keeps a node's position from one view to the next", () => {
    const board = boardNo(recordedChart(), 4);
    const { layout } = settled();
    const before = { ...layout.nodes.get(board.id)! };

    layout.sync(viewOf({ showSuggestions: false }), {});

    expect(layout.nodes.get(board.id)).toMatchObject({ x: before.x, y: before.y });
  });

  it("animates a later view instead of settling it at once", () => {
    const onTick = vi.fn();
    const view = viewOf();
    const layout = new ChartLayout(onTick);
    const onSettled = vi.fn();
    layout.sync(view, {});

    layout.run(view, true, onSettled);
    layout.stop();

    expect(onSettled).not.toHaveBeenCalled();
  });

  it("starts a newly collapsed group where its members were (regression KD-38)", () => {
    const campaign = namedGroup(recordedChart());
    const members = [...campaign.board_ids, ...campaign.observable_ids];
    const { layout } = settled({}, Object.fromEntries(members.map((id) => [id, { x: 500, y: 300 }])));

    layout.sync(viewOf({ collapsed: new Set([campaign.id]) }), {});

    expect(layout.nodes.get(campaign.id)).toMatchObject({ x: 500, y: 300 });
    expect(members.filter((id) => layout.nodes.has(id))).toEqual([]);
  });
});
