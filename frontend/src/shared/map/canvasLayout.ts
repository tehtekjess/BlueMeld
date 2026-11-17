// Drawing what follows the nodes' positions: the subnet tile's rectangle, host frames and "runs on" lines, and the
// stored edges (live connections and links, static trusts). Each shape is kept on what it follows, so a drag redraws
// it alone (canvasRedraw.ts).

import type { MapEdge, MapNode } from "../types";
import {
  boundsOf,
  curve,
  DECIMALS,
  EDGE,
  HOST_FRAME,
  LAYOUT_CELL,
  logWidth,
  numberOr,
  SUBNET_TILE,
  tileLabelWidth,
  worldPos,
  type Anchor,
  type Bounds,
  type World,
} from "./canvasModel";
import { el } from "./canvasDraw";
import { mergeEdges } from "./canvasCollapse";

/** Keep a drawn shape on what it follows: `redraw` runs when any of `ids` moves. */
export type Follow = (ids: readonly string[], redraw: () => void) => void;

/** A subnet tile's rectangle in world units: its systems' bounds, padded (with headroom over a host frame), and at
 * least as wide as `label`. */
export function subnetTileRect(
  members: readonly MapNode[],
  label: string,
  world: World,
): { x: number; y: number; width: number; height: number } {
  const ids = new Set(members.map((m) => m.id));
  const framed = members.some((m) => m.runs_on_id && ids.has(m.runs_on_id));
  const b = boundsOf(
    members.map((m) => worldPos(m, world)),
    SUBNET_TILE.pad,
  );
  const y0 = b.y0 - SUBNET_TILE.topExtra - (framed ? SUBNET_TILE.frameHeadroom : 0);
  const width = Math.max(b.x1 - b.x0, tileLabelWidth(label));
  return { x: b.x0, y: y0, width, height: b.y1 + SUBNET_TILE.bottomExtra - y0 };
}

/** What host frames and "runs on" lines are drawn from: the map's world, the systems as they are now, the subnet
 * whose tile each sits in (`tileSubnets`; null for none), where a line to a system ends (its badge, or its collapsed
 * subnet's summary), and how a drawn shape keeps up with a drag. */
export interface FrameDrawing {
  world: World;
  nodeAt: (id: string) => MapNode | undefined;
  tileOf: (id: string) => string | null;
  anchorAt: (id: string) => Anchor | undefined;
  follow: Follow;
}

/** VMs sharing a host draw inside one frame with the host. Guests placed elsewhere (another
 * subnet tile or band column, say) get a dashed "runs on" line instead of a frame spanning other systems; a line
 * to or from a system inside a collapsed subnet ends at the subnet's summary, and one inside a
 * single collapsed subnet is not drawn. Each host has a group of its own, redrawn when the host or
 * one of its guests moves. */
export function drawHostFrames(g: SVGGElement, nodes: readonly MapNode[], drawing: FrameDrawing): void {
  g.replaceChildren();
  const tiles = tileGrids(nodes, drawing);
  for (const { host, guests } of guestsByHost(nodes)) {
    const group = el("g", { class: "nm-host" }, g);
    const ids = [host.id, ...guests.map((n) => n.id)];
    const own = new Set(ids);
    const tile = tiles.get(tileKey(host, drawing.tileOf));
    const rest = { ids: (tile?.ids ?? []).filter((id) => !own.has(id)), pitch: tile?.pitch ?? LAYOUT_CELL.width };
    const draw = (): void => {
      const now = ids.map(drawing.nodeAt).filter((n): n is MapNode => n !== undefined);
      const [h, ...gs] = now;
      if (h) drawHost(group, { host: h, guests: gs, tile: rest }, drawing);
    };
    draw();
    drawing.follow(ids, draw);
  }
}

function drawHost(
  group: SVGGElement,
  { host, guests, tile }: { host: MapNode; guests: MapNode[]; tile: TileGrid },
  drawing: FrameDrawing,
): void {
  group.replaceChildren();
  const { world, anchorAt } = drawing;
  const hostEnd = anchorAt(host.id);
  const shows = (n: MapNode): boolean => anchorAt(n.id)?.isSummary === false;
  const near = shows(host) ? framedGuests(host, guests.filter(shows), tile, drawing) : [];
  for (const n of guests.filter((x) => !near.includes(x))) {
    const guestEnd = anchorAt(n.id);
    if (guestEnd && hostEnd) drawRunsOn(group, { guest: n, host, ends: [guestEnd, hostEnd] });
  }
  if (near.length) drawHostFrame(group, { host, near, guestCount: guests.length }, world);
}

/** The tile a system sits in, as a key: its band's column and its tile's subnet (or none). */
function tileKey(n: MapNode, tileOf: FrameDrawing["tileOf"]): string {
  return `${n.band} ${tileOf(n.id) ?? ""}`;
}

/** A tile's systems (or those of it not a host's own), and the distance across between neighbouring columns of its
 * grid. */
interface TileGrid {
  readonly ids: readonly string[];
  readonly pitch: number;
}

/** Each tile's systems and grid, by `tileKey`. */
function tileGrids(
  nodes: readonly MapNode[],
  { tileOf, world }: Pick<FrameDrawing, "tileOf" | "world">,
): Map<string, TileGrid> {
  const members = new Map<string, MapNode[]>();
  for (const n of nodes) {
    const key = tileKey(n, tileOf);
    const tile = members.get(key);
    if (tile) tile.push(n);
    else members.set(key, [n]);
  }
  const grids = new Map<string, TileGrid>();
  for (const [key, tile] of members) grids.set(key, { ids: tile.map((n) => n.id), pitch: columnPitch(tile, world) });
  return grids;
}

/** The distance across between neighbouring columns of a tile's grid: the least gap across between two of its
 * systems, the layout putting each in a column of the grid, all of one width, at least a cell. */
function columnPitch(tile: readonly MapNode[], world: World): number {
  const xs = [...new Set(tile.map((n) => Math.round(worldPos(n, world)[0])))].sort((a, b) => a - b);
  // A gap under a cell is two systems of one column, set apart by hand or by the jitter of a list.
  const gaps = xs
    .slice(1)
    .map((x, i) => x - (xs[i] ?? x))
    .filter((gap) => gap >= LAYOUT_CELL.width);
  return gaps.length ? Math.min(...gaps) : LAYOUT_CELL.width;
}

function guestsByHost(nodes: readonly MapNode[]): { host: MapNode; guests: MapNode[] }[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const groups = new Map<string, { host: MapNode; guests: MapNode[] }>();
  for (const n of nodes) {
    const host = n.runs_on_id ? byId.get(n.runs_on_id) : undefined;
    if (!host) continue;
    const group = groups.get(host.id) ?? { host, guests: [] };
    group.guests.push(n);
    groups.set(host.id, group);
  }
  return [...groups.values()];
}

/** The guests drawn in their host's frame: those in its band's column and its tile (or both in none) that sit
 * beside it, or beside a guest in the frame, in the tile's grid, as long as the frame holds no other system. The
 * layout puts a host's guests in the cells after it on its row, or on rows of their own a cell apart, so the frame
 * takes them all at any size of world; a guest dragged away gets a "runs on" line instead. */
function framedGuests(
  host: MapNode,
  guests: readonly MapNode[],
  tile: TileGrid,
  { world, tileOf, nodeAt }: Pick<FrameDrawing, "world" | "tileOf" | "nodeAt">,
): MapNode[] {
  const pending = guests.filter((n) => tileKey(n, tileOf) === tileKey(host, tileOf));
  const between = tile.ids.map(nodeAt).filter((n): n is MapNode => n !== undefined);
  const framed: MapNode[] = [host];
  const joins = (n: MapNode): boolean =>
    framed.some((f) => beside(n, f, tile.pitch, world)) && !holdsAny(frameBox([...framed, n], world), between, world);
  for (let i = pending.findIndex(joins); i >= 0; i = pending.findIndex(joins)) framed.push(...pending.splice(i, 1));
  return framed.slice(1);
}

/** Whether two systems are neighbours in a tile's grid `pitch` across: in the next column or row, or both. */
function beside(a: MapNode, b: MapNode, pitch: number, world: World): boolean {
  const [ax, ay] = worldPos(a, world);
  const [bx, by] = worldPos(b, world);
  return (
    Math.abs(ax - bx) <= pitch * HOST_FRAME.reachCells &&
    Math.abs(ay - by) <= LAYOUT_CELL.height * HOST_FRAME.reachCells
  );
}

/** Whether any of `nodes` is inside `b`. */
function holdsAny(b: Bounds, nodes: readonly MapNode[], world: World): boolean {
  return nodes.some((n) => {
    const [x, y] = worldPos(n, world);
    return x > b.x0 && x < b.x1 && y > b.y0 && y < b.y1;
  });
}

/** The frame around these systems, in world units. */
function frameBox(nodes: readonly MapNode[], world: World): Bounds {
  const b = boundsOf(
    nodes.map((n) => worldPos(n, world)),
    HOST_FRAME.pad,
  );
  return { x0: b.x0, y0: b.y0 - HOST_FRAME.topExtra, x1: b.x1, y1: b.y1 + HOST_FRAME.bottomExtra };
}

/** A dashed line from a guest to its host, between their badges or their collapsed subnets' summaries; none inside
 * one summary. */
function drawRunsOn(
  g: SVGGElement,
  { guest, host, ends: [a, b] }: { guest: MapNode; host: MapNode; ends: [Anchor, Anchor] },
): void {
  if (a.id === b.id) return;
  const [pa, pb] = [a.at(), b.at()];
  const d = curve(pa, pb, { bend: HOST_FRAME.runsOnBend, trimA: a.trim(pb), trimB: b.trim(pa) });
  const line = el("path", { d, class: "nm-runson" }, g);
  el("title", {}, line).textContent = `${guest.label} runs on ${host.label}`;
}

function drawHostFrame(
  g: SVGGElement,
  { host, near, guestCount }: { host: MapNode; near: readonly MapNode[]; guestCount: number },
  world: World,
): void {
  const { x0, y0, x1, y1 } = frameBox([host, ...near], world);
  el("rect", { x: x0, y: y0, width: x1 - x0, height: y1 - y0, rx: HOST_FRAME.corner, class: "nm-hostframe" }, g);
  const t = el("text", { x: x0 + HOST_FRAME.labelDx, y: y0 + HOST_FRAME.labelDy, class: "nm-hostframe-label" }, g);
  t.textContent = `${host.label} · ${guestCount} ${guestCount === 1 ? "guest" : "guests"}`;
}

/** A stored edge's path between two anchors, ending at their edges. */
function edgePath(a: Anchor, b: Anchor, { bend, extra }: { bend: number; extra: number }): string {
  const [pa, pb] = [a.at(), b.at()];
  return curve(pa, pb, { bend, trimA: a.trim(pb), trimB: b.trim(pa) + extra });
}

/** Stored edges: live connections and links (thicker the busier, the busiest pair the thickest) on one layer, static
 * trusts on another. An edge to a system inside a collapsed subnet ends at the subnet's summary, where edges of one
 * kind between the same two places merge, their counts added up. */
export function drawEdges(
  layers: { live: SVGGElement; static: SVGGElement },
  edges: readonly MapEdge[],
  { anchorAt, follow }: { anchorAt: (id: string) => Anchor | undefined; follow: Follow },
): void {
  layers.static.replaceChildren();
  layers.live.replaceChildren();
  const drawn = mergeEdges(edges, (id) => anchorAt(id)?.id ?? id);
  const busiest = Math.max(1, ...drawn.map((e) => numberOr(e.count, 1)));
  for (const e of drawn) {
    const a = anchorAt(e.from);
    const b = anchorAt(e.to);
    if (!a || !b) continue;
    const live = e.kind === "connection" || e.kind === "link";
    const path = live
      ? liveEdge(layers.live, e, { busiest, ends: [a, b] })
      : el("path", { class: `nm-static kind-${e.kind}` }, layers.static);
    const shape = live ? { bend: EDGE.bend, extra: 1 } : { bend: EDGE.staticBend, extra: 0 };
    path.setAttribute("d", edgePath(a, b, shape));
    follow([a.id, b.id], () => path.setAttribute("d", edgePath(a, b, shape)));
  }
}

function liveEdge(
  g: SVGGElement,
  e: MapEdge,
  { busiest, ends: [a, b] }: { busiest: number; ends: [Anchor, Anchor] },
): SVGPathElement {
  const w = logWidth(numberOr(e.count, 1), busiest, { min: EDGE.minWidth, range: EDGE.widthRange });
  return el(
    "path",
    {
      class: `nm-edge kind-${e.kind} from-${a.band} to-${b.band}`,
      "stroke-width": w.toFixed(DECIMALS.width),
      "marker-end": e.kind === "connection" ? "url(#nm-arrow-edge)" : "",
    },
    g,
  );
}
