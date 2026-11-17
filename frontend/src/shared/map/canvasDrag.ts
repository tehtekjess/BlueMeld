// Moving systems by hand: one system, every selected system, or a whole subnet tile, all by one offset that keeps
// every one of them inside the map's world and inside its own band's column. Pure functions only (no DOM).

import type { Band, MapNode } from "../types";
import { clampShare, DRAG, worldPos, type Point, type World } from "./canvasModel";

/** A node position, as shares of the map's world. */
export interface NodePosition {
  node_id: string;
  x: number;
  y: number;
}

/** Saved positions are rounded to a millionth of the world, far below a pixel. */
export const SHARE_SCALE = 1_000_000;

/** A group of systems moving together: where each started (world units), the x range each may take (its band's
 * column, `columnRange`), the point the offset is measured from, and how far the group may go each way before one of
 * its systems would leave the world or its column. */
export interface GroupMove {
  readonly ids: readonly string[];
  readonly starts: ReadonlyMap<string, Point>;
  readonly columns: ReadonlyMap<string, Point>;
  readonly from: Point;
  readonly limits: Readonly<{ x: Point; y: Point }>;
}

/** The x range, in world units, a system of `band` may be dragged across: its band's column, its centre
 * `DRAG.bandInset` clear of a neighbouring column, and inside the world's edges; the world's edges alone where the
 * world has no column for the band. */
export function columnRange(band: Band, world: World): Point {
  const lo = DRAG.minShare * world.width;
  const hi = DRAG.maxShare * world.width;
  const column = world.bands.find((b) => b.band === band);
  if (!column) return [lo, hi];
  const x0 = column.x0 > 0 ? column.x0 + DRAG.bandInset : column.x0;
  const x1 = column.x1 < world.width ? column.x1 - DRAG.bandInset : column.x1;
  return [Math.max(lo, x0), Math.min(hi, x1)];
}

/** The offsets along one axis that keep every start inside its own range; none when they can't all be. */
function axisLimits(starts: readonly { at: number; range: Point }[]): Point {
  const lo = Math.max(...starts.map((s) => s.range[0] - s.at));
  const hi = Math.min(...starts.map((s) => s.range[1] - s.at));
  return lo <= hi ? [lo, hi] : [0, 0];
}

/** Start moving `nodes` together, measuring the offset from `from` (world units): a grabbed system's own position,
 * so it lands under the pointer, or where the pointer pressed a tile. */
export function startMove(nodes: readonly MapNode[], from: Point, world: World): GroupMove {
  const placed = nodes.map((n) => ({ id: n.id, at: worldPos(n, world), column: columnRange(n.band, world) }));
  const tall: Point = [DRAG.minShare * world.height, DRAG.maxShare * world.height];
  return {
    ids: placed.map((p) => p.id),
    starts: new Map(placed.map((p) => [p.id, p.at] as const)),
    columns: new Map(placed.map((p) => [p.id, p.column] as const)),
    from,
    limits: {
      x: axisLimits(placed.map((p) => ({ at: p.at[0], range: p.column }))),
      y: axisLimits(placed.map((p) => ({ at: p.at[1], range: tall }))),
    },
  };
}

function clamp(v: number, [lo, hi]: Point): number {
  return Math.max(lo, Math.min(hi, v));
}

/** The offset for the pointer at `to`, held back so no system of the group leaves the world or its column. */
export function moveBy(move: GroupMove, to: Point): Point {
  return [clamp(to[0] - move.from[0], move.limits.x), clamp(to[1] - move.from[1], move.limits.y)];
}

/** A world coordinate as a share of `size`, kept inside the world's edges and rounded. */
function share(world: number, size: number): number {
  return Math.round(clampShare(world, size) * SHARE_SCALE) / SHARE_SCALE;
}

/** Where every system of the group is after `offset`, as shares of the world; a system that started outside its
 * band's column lands inside it. */
export function movedShares(move: GroupMove, offset: Point, world: World): NodePosition[] {
  return move.ids.map((id) => {
    const [x, y] = move.starts.get(id) ?? move.from;
    const column = move.columns.get(id);
    const across = x + offset[0];
    return {
      node_id: id,
      x: share(column ? clamp(across, column) : across, world.width),
      y: share(y + offset[1], world.height),
    };
  });
}
