import { describe, expect, it } from "vitest";
import type { MapLine, MapNode } from "../types";
import mapFixture from "../../test/fixtures/api/workspace-map.json";
import { nth } from "../../test/render";
import {
  boundsOf,
  centreOf,
  clampShare,
  classToken,
  curve,
  DEFAULT_WORLD,
  easeInOut,
  easeOut,
  fanBend,
  fitBounds,
  fitTransform,
  HEX_POINTS,
  lerp,
  lineTitle,
  logWidth,
  numberOr,
  recencyHeat,
  shortLabel,
  worldBounds,
  worldPos,
  zoomAbout,
} from "./canvasModel";

const lines = mapFixture.lines as unknown as MapLine[];
const nodes = mapFixture.nodes as unknown as MapNode[];
const ttpLine = lines.find((l) => l.layer === "ttp" && l.from && !l.draft && !l.actor?.is_default)!;
const HOUR = 3_600_000;
const NOW = Date.parse("2026-09-23T12:00:00Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();
/** A node at these shares of the world (the recorded first node, moved). */
const at = (x: number, y: number): MapNode => ({ ...nth(nodes, 0), x, y });

describe("numberOr", () => {
  it.each([
    [undefined, 5],
    [0, 5],
    [Number.NaN, 5],
    [3, 3],
    [-2, -2],
    [0.5, 0.5],
  ])("gives %s or else the fallback: %s", (n, expected) => {
    expect(numberOr(n, 5)).toBe(expected);
  });
});

describe("classToken", () => {
  it.each([
    ["first_contact", "first-contact"],
    ["a_b_c", "a-b-c"],
    ["plain", "plain"],
    ["", ""],
  ])("turns %j into the class-name part %j", (value, token) => {
    expect(classToken(value)).toBe(token);
  });
});

/** All of the smallest world, which the recorded maps are drawn in. */
const WHOLE_WORLD = worldBounds(DEFAULT_WORLD);

describe("world positions", () => {
  it.each([
    [{ x: 0, y: 0 }, [0, 0]],
    [{ x: 1, y: 1 }, [1600, 1000]],
    [{ x: 0.5, y: 0.25 }, [800, 250]],
  ])("places shares %j at world units %j", (share, world) => {
    expect(worldPos(share, DEFAULT_WORLD)).toEqual(world);
  });

  it.each([
    [800, 0.5],
    [16, 0.01],
    [0, 0.01],
    [-50, 0.01],
    [1584, 0.99],
    [1600, 0.99],
    [2000, 0.99],
  ])("keeps a dragged position of %d world units inside the world as share %d", (world, share) => {
    expect(clampShare(world, 1600)).toBeCloseTo(share, 10);
  });
});

describe("curve", () => {
  const trims = { bend: 0, trimA: 10, trimB: 10 };

  it.each([
    ["the default bend", { a: [0, 0], b: [100, 0] }, "M0.0,0.0 Q50.0,18.0 100.0,0.0"],
    ["a negative bend", { a: [0, 0], b: [100, 0], bend: -0.1 }, "M0.0,0.0 Q50.0,-10.0 100.0,0.0"],
    ["a vertical chord", { a: [0, 0], b: [0, 100] }, "M0.0,0.0 Q-18.0,50.0 0.0,100.0"],
    ["trimmed ends", { a: [0, 0], b: [100, 0], ...trims }, "M10.0,0.0 Q50.0,0.0 90.0,0.0"],
    ["a chord just long enough to trim", { a: [0, 0], b: [27, 0], ...trims }, "M10.0,0.0 Q13.5,0.0 17.0,0.0"],
    ["a chord too short to trim", { a: [0, 0], b: [26, 0], ...trims }, "M0.0,0.0 Q13.0,0.0 26.0,0.0"],
    ["a single point", { a: [5, 5], b: [5, 5] }, "M5.0,5.0 Q5.0,5.0 5.0,5.0"],
  ] as const)("draws %s", (_case, { a, b, ...opts }, path) => {
    expect(curve(a, b, opts)).toBe(path);
  });
});

describe("fanBend", () => {
  it.each([
    [0, 0.14],
    [1, 0.05],
    [2, 0.23],
    [3, -0.04],
    [4, 0.32],
  ])("bends parallel line %d by %d, alternating sides", (n, bend) => {
    expect(fanBend(n)).toBeCloseTo(bend, 10);
  });
});

describe("logWidth", () => {
  const scale = { min: 1, range: 2.6 };

  it.each([
    [0, 3, 1],
    [1, 3, 2.3],
    [3, 3, 3.6],
    [1, 1, 3.6],
  ])("gives a count of %d (busiest %d) a stroke of %d", (count, busiest, width) => {
    expect(logWidth(count, busiest, scale)).toBeCloseTo(width, 10);
  });
});

describe("lineTitle", () => {
  it.each<[string, MapLine, string]>([
    ["one event", { layer: "events", from: "a", to: "b", count: 1, kinds: ["auth"] }, "1 event: auth"],
    [
      "several events",
      { layer: "events", from: "a", to: "b", count: 3, kinds: ["delivery", "connection"] },
      "3 events: delivery, connection",
    ],
    ["an events line without a count or kinds", { layer: "events", from: "a", to: "b" }, "1 event: "],
    ["a TTP with nothing known", { layer: "ttp", from: null, to: "b" }, ""],
    ["a TTP with only a technique", { layer: "ttp", from: null, to: "b", technique_name: "PowerShell" }, "PowerShell"],
  ])("names %s", (_case, line, title) => {
    expect(lineTitle(line)).toBe(title);
  });

  it("names a recorded TTP report by key, technique and actor", () => {
    expect(lineTitle(ttpLine)).toBe(
      `${ttpLine.key} ${ttpLine.attack_id} ${ttpLine.technique_name} · ${ttpLine.actor!.name}`,
    );
  });

  it("marks a draft report", () => {
    expect(lineTitle({ ...ttpLine, draft: true })).toMatch(/ \(draft\)$/);
  });
});

describe("recencyHeat", () => {
  it.each([
    ["no event", null, 0],
    ["no event (missing)", undefined, 0],
    ["no event (empty)", "", 0],
    ["an event in the future", ago(-HOUR), 1],
    ["an event just now", ago(0), 1],
    ["an event 59 minutes ago", ago(HOUR - 60_000), 1],
    ["an event exactly an hour ago", ago(HOUR), 0.7],
    ["an event 23 hours ago", ago(23 * HOUR), 0.7],
    ["an event exactly a day ago", ago(24 * HOUR), 0.4],
    ["an event 71 hours ago", ago(71 * HOUR), 0.4],
    ["an event exactly three days ago", ago(72 * HOUR), 0.15],
    ["an event a month ago", ago(720 * HOUR), 0.15],
  ])("warms the halo for %s", (_case, last, heat) => {
    expect(recencyHeat(last, NOW)).toBe(heat);
  });
});

describe("shortLabel", () => {
  it.each([
    ["", ""],
    ["DC-01", "DC-01"],
    ["x".repeat(24), "x".repeat(24)],
    ["x".repeat(25), "x".repeat(23) + "…"],
    ["cdn-update-service.example.net", "cdn-update-service.exam…"],
  ])("shortens %j to %j", (label, short) => {
    expect(shortLabel(label)).toBe(short);
  });
});

describe("bounds and fitting", () => {
  it.each([
    [[[3, 4]], 0, { x0: 3, y0: 4, x1: 3, y1: 4 }],
    [
      [
        [0, 0],
        [10, 20],
      ],
      5,
      { x0: -5, y0: -5, x1: 15, y1: 25 },
    ],
    [
      [
        [10, 20],
        [-10, -20],
        [0, 0],
      ],
      0,
      { x0: -10, y0: -20, x1: 10, y1: 20 },
    ],
  ] as const)("bounds %j grown by %d", (points, pad, bounds) => {
    expect(boundsOf(points, pad)).toEqual(bounds);
  });

  it("frames the whole world when there are no nodes", () => {
    expect(fitBounds([], 90, DEFAULT_WORLD)).toEqual(WHOLE_WORLD);
  });

  it("frames at least the minimum size around one node", () => {
    expect(fitBounds([at(0.5, 0.5)], 90, DEFAULT_WORLD)).toEqual({ x0: 540, y0: 330, x1: 1060, y1: 670 });
  });

  // Two nodes 400 world units apart: a padding of 60 makes the frame exactly the minimum 520 wide.
  it.each([
    ["exactly the minimum width, kept", 60, { x0: 340, x1: 860 }],
    ["just under the minimum, widened about its centre", 59, { x0: 340, x1: 860 }],
    ["just over the minimum, kept", 61, { x0: 339, x1: 861 }],
  ])("frames two nodes %s", (_case, padding, frame) => {
    expect(fitBounds([at(0.25, 0.5), at(0.5, 0.5)], padding, DEFAULT_WORLD)).toEqual({ ...frame, y0: 330, y1: 670 });
  });

  it("frames nodes spread wider than the minimum by their padded bounds", () => {
    expect(fitBounds([at(0.1, 0.1), at(0.9, 0.9)], 90, DEFAULT_WORLD)).toEqual({ x0: 70, y0: 10, x1: 1530, y1: 990 });
  });
});

describe("fitTransform", () => {
  const screen = { width: 1000, height: 600, insetTop: 0, insetRight: 0 };

  it.each([
    ["the whole world on a plain screen", WHOLE_WORLD, screen, { k: 0.576, x: 39.2, y: 12 }],
    [
      "the whole world beside the overlays",
      WHOLE_WORLD,
      { ...screen, insetTop: 100, insetRight: 200 },
      { k: 0.48, x: 16, y: 110 },
    ],
    [
      "the whole world on a narrow screen, which ignores the right inset",
      WHOLE_WORLD,
      { ...screen, width: 700, insetRight: 200 },
      { k: 0.42, x: 14, y: 90 },
    ],
    [
      "the whole world on a screen smaller than the minimum view",
      WHOLE_WORLD,
      { width: 100, height: 50, insetTop: 0, insetRight: 0 },
      { k: 0.096, x: 23.2, y: 2 },
    ],
    [
      "a small area, at most four times zoomed",
      { x0: 0, y0: 0, x1: 100, y1: 100 },
      screen,
      { k: 3.84, x: 308, y: 108 },
    ],
  ])("frames %s", (_case, bounds, view, expected) => {
    const t = fitTransform(bounds, view);

    expect(t.k).toBeCloseTo(expected.k, 10);
    expect(t.x).toBeCloseTo(expected.x, 10);
    expect(t.y).toBeCloseTo(expected.y, 10);
  });

  it("applies the right inset on a screen just wider than the cut-off", () => {
    const t = fitTransform(WHOLE_WORLD, { ...screen, width: 701, insetRight: 200 });

    expect(t.k).toBeCloseTo((501 / 1600) * 0.96, 10);
  });
});

describe("zoomAbout", () => {
  const size = { width: 1000, height: 600 };
  const start = { k: 1, x: 40, y: -20 };

  it.each([
    [2, 2],
    [0.5, 0.5],
    [1, 1],
    [100, 8],
    [0.01, 0.2],
  ])("zooms by %d to scale %d, within the limits", (factor, k) => {
    expect(zoomAbout(start, factor, centreOf(size)).k).toBeCloseTo(k, 10);
  });

  it.each([2, 0.5, 100, 0.01])("keeps the point under the centre in place when zooming by %d", (factor) => {
    const t = zoomAbout(start, factor, centreOf(size));

    expect((500 - t.x) / t.k).toBeCloseTo((500 - start.x) / start.k, 10);
    expect((300 - t.y) / t.k).toBeCloseTo((300 - start.y) / start.k, 10);
  });

  it("zooms in about the centre of the screen", () => {
    expect(zoomAbout({ k: 1, x: 0, y: 0 }, 2, centreOf(size))).toEqual({ k: 2, x: -500, y: -300 });
  });

  it.each([2, 0.5])("keeps a point under the pointer in place when zooming by %d (a double-click)", (factor) => {
    const at = [120, 450] as const;
    const t = zoomAbout(start, factor, at);

    expect((at[0] - t.x) / t.k).toBeCloseTo((at[0] - start.x) / start.k, 10);
    expect((at[1] - t.y) / t.k).toBeCloseTo((at[1] - start.y) / start.k, 10);
  });
});

describe("easing and interpolation", () => {
  it.each([
    [0, 0],
    [0.25, 0.125],
    [0.5, 0.5],
    [0.75, 0.875],
    [1, 1],
  ])("eases in and out at %d to %d", (t, e) => {
    expect(easeInOut(t)).toBeCloseTo(e, 10);
  });

  it.each([
    [0, 0],
    [0.5, 0.875],
    [1, 1],
  ])("eases out at %d to %d", (t, e) => {
    expect(easeOut(t)).toBeCloseTo(e, 10);
  });

  it.each([
    [0, 10, 0, 0],
    [0, 10, 1, 10],
    [0, 10, 0.5, 5],
    [10, 0, 0.25, 7.5],
    [-4, 4, 0.5, 0],
    [0, 10, 2, 20],
  ])("interpolates from %d to %d at %d to %d", (a, b, share, value) => {
    expect(lerp(a, b, share)).toBe(value);
  });
});

describe("the adversary hexagon", () => {
  it("has six corners on a circle just outside the badge, starting at the top", () => {
    const corners = HEX_POINTS.split(" ").map((p) => p.split(",").map(Number));

    expect(corners).toHaveLength(6);
    expect(corners[0]).toEqual([0, -20]);
    expect(corners.map(([x, y]) => Math.hypot(x!, y!))).toEqual(Array(6).fill(expect.closeTo(20, 1)));
  });
});
