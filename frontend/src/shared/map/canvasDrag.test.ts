import { describe, expect, it } from "vitest";
import type { MapNode } from "../types";
import { DEFAULT_WORLD, type World } from "./canvasModel";
import { moveBy, movedShares, startMove } from "./canvasDrag";

/** The smallest world, all of it blue space, so only the world's own edges hold a drag back. */
const OPEN: World = { ...DEFAULT_WORLD, bands: [{ band: "blue", x0: 0, x1: DEFAULT_WORLD.width }] };
const W = OPEN.width;
const H = OPEN.height;
const at = (id: string, x: number, y: number): MapNode => ({ id, label: id, kind: "host", band: "blue", x, y });
/** Two systems of a tile, 0.1 of the world apart across. */
const tile = [at("a", 0.5, 0.5), at("b", 0.6, 0.55)];

function moved(to: readonly [number, number], from: readonly [number, number] = [800, 500]) {
  const move = startMove(tile, from, OPEN);
  return movedShares(move, moveBy(move, to), OPEN).map((p) => [p.node_id, p.x, p.y]);
}

/** Where `nodes` land in the smallest world (red 0–496, grey 496–1040, blue 1040–1600) when the pointer moves by
 * `by` from the first one. */
function movedInBands(nodes: MapNode[], by: readonly [number, number]) {
  const from: [number, number] = [nodes[0]!.x * W, nodes[0]!.y * H];
  const move = startMove(nodes, from, DEFAULT_WORLD);
  return movedShares(move, moveBy(move, [from[0] + by[0], from[1] + by[1]]), DEFAULT_WORLD).map((p) => [
    p.node_id,
    p.x,
    p.y,
  ]);
}

describe("moving systems together", () => {
  it("moves every system by the pointer's offset", () => {
    expect(moved([880, 450])).toEqual([
      ["a", 0.55, 0.45],
      ["b", 0.65, 0.5],
    ]);
  });

  it("lands a grabbed system under the pointer when the offset is measured from it", () => {
    const move = startMove([at("a", 0.5, 0.5)], [0.5 * W, 0.5 * H], OPEN);

    expect(movedShares(move, moveBy(move, [160, 100]), OPEN)).toEqual([{ node_id: "a", x: 0.1, y: 0.1 }]);
  });

  it.each([
    [
      "right",
      [9000, 500],
      [
        ["a", 0.89, 0.5],
        ["b", 0.99, 0.55],
      ],
    ],
    [
      "left",
      [-9000, 500],
      [
        ["a", 0.01, 0.5],
        ["b", 0.11, 0.55],
      ],
    ],
    [
      "down",
      [800, 9000],
      [
        ["a", 0.5, 0.94],
        ["b", 0.6, 0.99],
      ],
    ],
    [
      "up",
      [800, -9000],
      [
        ["a", 0.5, 0.01],
        ["b", 0.6, 0.06],
      ],
    ],
  ] as const)("holds the group back at the world's %s edge, keeping its shape", (_edge, to, expected) => {
    expect(moved(to)).toEqual(expected);
  });

  it("keeps every system just inside the world, as one dragged alone is", () => {
    const move = startMove([at("a", 0.5, 0.5)], [0, 0], OPEN);

    expect(movedShares(move, moveBy(move, [99_999, -99_999]), OPEN)).toEqual([{ node_id: "a", x: 0.99, y: 0.01 }]);
  });

  it("does not move a group spread wider than the world allows along that side", () => {
    const wide = [at("a", 0.005, 0.5), at("b", 0.995, 0.5)];
    const move = startMove(wide, [800, 500], OPEN);

    expect(moveBy(move, [900, 600])).toEqual([0, 100]);
  });

  it("rounds positions to a millionth of the world", () => {
    const move = startMove([at("a", 0.5, 0.5)], [800, 500], OPEN);

    const [p] = movedShares(move, moveBy(move, [800 + 1 / 3, 500]), OPEN);

    expect(p?.x).toBe(0.500208);
  });
});

describe("moving systems inside their band's column", () => {
  // A badge's 18 units stay clear of the next column: blue from 1058, grey 514 to 1022, red to 478.
  it("keeps a system inside its own band's column", () => {
    expect(movedInBands([at("a", 0.8, 0.5)], [-9000, 0])).toEqual([["a", 1058 / W, 0.5]]);
  });

  it("holds a group back at the edge of any of its systems' columns, keeping its shape", () => {
    const pair = [at("a", 0.8, 0.5), at("b", 0.9, 0.5)];

    expect(movedInBands(pair, [-9000, 0])).toEqual([
      ["a", 1058 / W, 0.5],
      ["b", (1058 + 160) / W, 0.5],
    ]);
  });

  it("holds a selection spanning bands back where the first of its systems meets its column's edge", () => {
    const pair = [at("blue", 0.8, 0.5), { ...at("red", 0.15, 0.6), band: "red" as const }];

    expect(movedInBands(pair, [9000, 0])).toEqual([
      ["blue", (1280 + 238) / W, 0.5],
      ["red", 478 / W, 0.6],
    ]);
  });

  it("leaves a selection spanning bands only vertical room when its systems sit at their columns' facing edges", () => {
    const pair = [at("blue", 1058 / W, 0.5), { ...at("red", 478 / W, 0.6), band: "red" as const }];

    expect(movedInBands(pair, [300, 100])).toEqual([
      ["blue", 1058 / W, 0.6],
      ["red", 478 / W, 0.7],
    ]);
  });

  it("brings a system placed outside its band's column into it", () => {
    expect(movedInBands([at("a", 0.5, 0.5)], [10, 0])).toEqual([["a", 1058 / W, 0.5]]);
  });

  it("keeps to the world's edges alone where the world has no column for the system's band", () => {
    const noColumns: World = { ...DEFAULT_WORLD, bands: [] };
    const move = startMove([at("a", 0.5, 0.5)], [800, 500], noColumns);

    expect(movedShares(move, moveBy(move, [-9000, 500]), noColumns)).toEqual([{ node_id: "a", x: 0.01, y: 0.5 }]);
  });
});
