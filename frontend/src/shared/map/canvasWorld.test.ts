import { describe, expect, it } from "vitest";
import type { MapNode, MapWorld } from "../types";
import mapFixture from "../../test/fixtures/api/workspace-map.json";
import { nth } from "../../test/render";
import {
  centreOf,
  DEFAULT_WORLD,
  fitBounds,
  fitTransform,
  keepView,
  labelsShown,
  mapWorld,
  minScale,
  NODE,
  sameWorld,
  SUBNET_TILE,
  tileLabelWidth,
  worldBounds,
  worldPos,
  ZOOM,
  zoomAbout,
  type Viewport,
} from "./canvasModel";
import { subnetTileRect } from "./canvasLayout";
import { GROWN_WORLD, SCREEN } from "./canvasTestKit";
// shared with the backend's layout (backend/tests/map_geometry.json, a byte-identical copy)
import geometry from "./map_geometry.json";

const nodes = mapFixture.nodes as unknown as MapNode[];
/** The test screen, with nothing over the map. */
const VIEW: Viewport = { ...SCREEN, insetTop: 0, insetRight: 0 };
/** A node at these shares of the world (the recorded first node, moved). */
const at = (x: number, y: number): MapNode => ({ ...nth(nodes, 0), x, y });
/** The badge's size on screen at which labels start to show, as a zoom. */
const LABEL_ZOOM = ZOOM.labelMinBadgePx / (NODE.radius * 2);

describe("the map's world", () => {
  it("is 1600 by 1000 at its smallest, with the three spaces side by side", () => {
    expect(DEFAULT_WORLD).toEqual({
      width: 1600,
      height: 1000,
      bands: [
        { band: "red", x0: 0, x1: 496 },
        { band: "grey", x0: 496, x1: 1040 },
        { band: "blue", x0: 1040, x1: 1600 },
      ],
    });
  });

  it.each([
    ["without a world (stored before maps grew)", undefined],
    ["with no world", null],
    ["with an empty world", { width: 0, height: 0, bands: [] }],
    ["with a world of no height", { width: 3200, height: Number.NaN, bands: [] }],
    ["with a world without bands", { width: 3200, height: 2000 } as MapWorld],
  ])("draws a map %s in the smallest world", (_case, world) => {
    expect(mapWorld(world)).toBe(DEFAULT_WORLD);
  });

  it("draws a map in its own world", () => {
    expect(mapWorld(GROWN_WORLD)).toBe(GROWN_WORLD);
  });

  it("places shares at the units of the map's own world", () => {
    expect(worldPos({ x: 0.5, y: 0.25 }, GROWN_WORLD)).toEqual([3200, 1000]);
  });

  it("frames all of the map's own world when fitting no nodes", () => {
    expect(fitBounds([], 90, GROWN_WORLD)).toEqual({ x0: 0, y0: 0, x1: 6400, y1: 4000 });
  });

  it("frames a node where the map's own world has it", () => {
    expect(fitBounds([at(0.5, 0.5)], 90, GROWN_WORLD)).toEqual({ x0: 2940, y0: 1830, x1: 3460, y1: 2170 });
  });

  it.each([
    ["a copy", { ...GROWN_WORLD, bands: GROWN_WORLD.bands.map((b) => ({ ...b })) }, true],
    ["a taller world", { ...GROWN_WORLD, height: 4001 }, false],
    [
      "a world whose columns moved",
      { ...GROWN_WORLD, bands: [...GROWN_WORLD.bands.slice(0, 2), { band: "blue", x0: 1117, x1: 6400 }] },
      false,
    ],
    ["a world with fewer columns", { ...GROWN_WORLD, bands: GROWN_WORLD.bands.slice(0, 2) }, false],
  ] as const)("tells %s apart from the world it was", (_case, other, same) => {
    expect(sameWorld(GROWN_WORLD, other)).toBe(same);
  });
});

describe("zooming out", () => {
  it("goes as far as 20% in the smallest world", () => {
    expect(minScale(DEFAULT_WORLD, VIEW)).toBe(ZOOM.min);
  });

  it("goes far enough to see all of a large world, and half as far again", () => {
    const fitAll = fitTransform(worldBounds(GROWN_WORLD), VIEW).k;

    expect(minScale(GROWN_WORLD, VIEW)).toBeCloseTo(fitAll * ZOOM.fitOutShare, 10);
  });

  it("zooms out by hand to the limit it is given", () => {
    expect(zoomAbout({ k: 1, x: 0, y: 0 }, 0.01, centreOf(SCREEN), 0.05).k).toBe(0.05);
  });

  it("keeps the same share of the world in view when the world grows", () => {
    const before = { k: 0.5, x: 100, y: 50 };

    const after = keepView(before, { from: DEFAULT_WORLD, to: GROWN_WORLD }, SCREEN);

    expect(after.k).toBe(before.k);
    expect((500 - after.x) / after.k / GROWN_WORLD.width).toBeCloseTo((500 - before.x) / before.k / 1600, 10);
    expect((300 - after.y) / after.k / GROWN_WORLD.height).toBeCloseTo((300 - before.y) / before.k / 1000, 10);
  });
});

describe("labels", () => {
  it.each([
    ["badges at their full size", 1, true],
    ["badges exactly big enough", LABEL_ZOOM, true],
    ["badges just too small", LABEL_ZOOM - 0.001, false],
    ["a large map seen whole", 0.15, false],
  ])("show for %s", (_case, k, shown) => {
    expect(labelsShown(k)).toBe(shown);
  });
});

// The backend lays tiles out (environment/map_layout.py) in cells, a tile's first row of systems below its box's top
// by its padding and a host frame's headroom, its last row above its bottom by its padding, and a gap between boxes
// (map_geometry.json); the frontend draws each tile from its systems and its label. Drawn this way, tiles laid out
// side by side or one above the other never overlap.
const CELL_WIDTH = geometry.cell.width;
const FIRST_ROW = geometry.subnet_tile.pad + geometry.subnet_tile.top_extra + geometry.subnet_tile.frame_headroom;
const BOX_BOTTOM = geometry.subnet_tile.pad + geometry.subnet_tile.bottom_extra;
const GAP = geometry.subnet_tile.gap;
const LONGEST_LABEL = "x".repeat(SUBNET_TILE.labelMaxChars);

/** A tile's systems in one row of cells from its box's top left corner, in the smallest world. */
function row(x0: number, y0: number, count: number): MapNode[] {
  return Array.from({ length: count }, (_, i) => ({ ...at(0, 0), id: `n${x0}_${y0}_${i}`, runs_on_id: null })).map(
    (n, i) => ({
      ...n,
      x: (x0 + CELL_WIDTH * (i + 0.5)) / DEFAULT_WORLD.width,
      y: (y0 + FIRST_ROW) / DEFAULT_WORLD.height,
    }),
  );
}

function overlap(a: { x: number; y: number; width: number; height: number }, b: typeof a): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

describe("subnet tiles at the layout's spacing", () => {
  it("is at least as wide as its label", () => {
    const tile = subnetTileRect(row(0, 0, 1), LONGEST_LABEL, DEFAULT_WORLD);

    expect(tile.width).toBe(tileLabelWidth(LONGEST_LABEL));
    expect(tile.width).toBe(SUBNET_TILE.labelDx + 40 * SUBNET_TILE.labelCharWidth + SUBNET_TILE.labelEndPad);
  });

  it("stays inside the box the layout gives it, with a host frame's headroom", () => {
    const [host, guest] = row(0, 0, 2) as [MapNode, MapNode];

    const tile = subnetTileRect([host, { ...guest, runs_on_id: host.id }], "", DEFAULT_WORLD);

    expect(tile).toEqual({ x: 0, y: 0, width: 2 * CELL_WIDTH, height: FIRST_ROW + BOX_BOTTOM });
  });

  it("never overlaps the tile beside it, its label room included", () => {
    const left = subnetTileRect(row(0, 0, 1), LONGEST_LABEL, DEFAULT_WORLD);
    const right = subnetTileRect(row(left.width + GAP, 0, 3), LONGEST_LABEL, DEFAULT_WORLD);

    expect(overlap(left, right)).toBe(false);
  });

  it("never overlaps the tile below it", () => {
    const above = subnetTileRect(row(0, 0, 4), "", DEFAULT_WORLD);
    const below = subnetTileRect(row(0, FIRST_ROW + BOX_BOTTOM + GAP, 4), "", DEFAULT_WORLD);

    expect(overlap(above, below)).toBe(false);
  });
});
