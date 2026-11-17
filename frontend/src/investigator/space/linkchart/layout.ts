// The link chart's layout: one d3-force simulation over the drawn nodes, pulled towards a slot
// per group, with what connects to nothing held in rows on a shelf underneath. Pinned nodes stay
// where someone put them.

import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type ForceLink,
  type Simulation,
} from "d3-force";
import type { Pins, Point, SimLink, SimNode } from "./chartTypes";
import { FORCES, LAYOUT, SHELF, SIMULATION, coord, half } from "./geometry";
import type { ChartView, VGroup, VNode } from "./model";

const HASH_MULTIPLIER = 31;
const JITTER_STEPS = 1000;
/** The middle of a unit interval: centres the jitter. */
const MIDPOINT = 0.5;

/** The shelf's frame, round the rows of loose nodes, in chart coordinates. */
export interface Shelf {
  x: number;
  y: number;
  width: number;
  height: number;
  /** How many boards (and observables) sit on it. */
  boards: number;
  observables: number;
}

/** Where every node is pulled, which nodes sit on the shelf, and its frame when any do. */
export interface LayoutPlan {
  slots: Map<string, Point>;
  loose: Set<string>;
  shelf: Shelf | null;
}

/** Whether someone pinned the node (its x is fixed). */
export function isPinned(n: SimNode): boolean {
  return n.fx !== null && n.fx !== undefined;
}

/** Where a pinned node is fixed, or null when it moves freely. */
export function pinnedAt(n: SimNode): Point | null {
  return typeof n.fx === "number" && typeof n.fy === "number" ? { x: n.fx, y: n.fy } : null;
}

/** The simulation and its nodes, which keep their positions from one view to the next. */
export class ChartLayout {
  readonly nodes = new Map<string, SimNode>();
  /** The shelf of the view last synced, or null when nothing sits on it. */
  shelf: Shelf | null = null;
  private readonly links: ForceLink<SimNode, SimLink>;
  private readonly sim: Simulation<SimNode, SimLink>;

  /** `onTick` redraws the positions; it runs on every tick of an animated layout. */
  constructor(onTick: () => void) {
    this.links = forceLink<SimNode, SimLink>()
      .id((d) => d.id)
      .distance((l) => FORCES.linkDistance[l.kind])
      .strength((l) => FORCES.linkStrength[l.kind]);
    this.sim = forceSimulation<SimNode, SimLink>()
      .force("link", this.links)
      .force(
        "charge",
        forceManyBody<SimNode>().strength((d) => (d.loose ? SHELF.charge : FORCES.charge[d.kind])),
      )
      .force("collide", forceCollide<SimNode>().radius(collideRadius).iterations(FORCES.collideIterations))
      .force(
        "x",
        forceX<SimNode>((d) => d.slot.x).strength((d) => (d.loose ? SHELF.pull : FORCES.pullX)),
      )
      .force(
        "y",
        forceY<SimNode>((d) => d.slot.y).strength((d) => (d.loose ? SHELF.pull : FORCES.pullY)),
      )
      .on("tick", onTick)
      .stop();
  }

  stop(): void {
    this.sim.stop();
  }

  /** Adds, updates and drops nodes for a new view. Pins fix nodes where someone put them. */
  sync(view: ChartView, pins: Pins): void {
    const plan = layoutPlan(view);
    this.shelf = plan.shelf;
    // new nodes first: a newly collapsed group starts where its members are, so they must still be here
    for (const n of view.nodes) {
      const slot = plan.slots.get(n.id) ?? { x: 0, y: 0 };
      const s = this.nodes.get(n.id) ?? this.add(n, slot);
      s.kind = n.kind;
      s.slot = slot;
      s.loose = plan.loose.has(n.id);
      applyPin(s, pins[n.id]);
    }
    const alive = new Set(view.nodes.map((n) => n.id));
    for (const id of [...this.nodes.keys()]) if (!alive.has(id)) this.nodes.delete(id);
  }

  /**
   * Runs the simulation on the view's nodes and links: animated from where the nodes are, or
   * settled at once and then drawn with `onSettled`.
   */
  run(view: ChartView, animate: boolean, onSettled: () => void): void {
    const simNodes = view.nodes.map((n) => this.nodes.get(n.id)).filter((s) => s !== undefined);
    const links: SimLink[] = view.edges
      .filter((e) => e.kind !== "sugg" && this.nodes.has(e.a) && this.nodes.has(e.b))
      .map((e) => ({ source: e.a, target: e.b, kind: e.kind }));
    this.sim.nodes(simNodes);
    this.links.links(links);
    if (animate) {
      this.sim.alpha(SIMULATION.animateAlpha).restart();
      return;
    }
    this.sim.alpha(SIMULATION.settleAlpha);
    for (let i = 0; i < SIMULATION.settleTicks; i++) this.sim.tick();
    onSettled();
  }

  /** Lets a pinned node move freely again. */
  unpin(n: SimNode): void {
    n.fx = n.fy = null;
  }

  /** Restarts the simulation so the nodes settle again after a pin is released. */
  reheat(): void {
    this.sim.alpha(SIMULATION.releaseAlpha).restart();
  }

  /** Keeps the simulation running while a node is dragged, so its neighbours follow. */
  keepWarm(): void {
    this.sim.alphaTarget(SIMULATION.dragAlphaTarget).restart();
  }

  /** Lets the simulation cool down and stop after a drag. */
  letCool(): void {
    this.sim.alphaTarget(SIMULATION.restAlphaTarget);
  }

  private add(n: VNode, slot: Point): SimNode {
    // a collapsed group starts where its members were; everything else near its slot
    const members = (n.group?.members ?? []).map((m) => this.nodes.get(m)).filter((m) => m !== undefined);
    const start = members.length
      ? { x: avg(members.map((m) => coord(m.x))), y: avg(members.map((m) => coord(m.y))) }
      : { x: slot.x + jitter(n.id, LAYOUT.jitterX), y: slot.y + jitter(`${n.id}y`, LAYOUT.jitterY) };
    const s: SimNode = { id: n.id, kind: n.kind, slot, loose: false, w: 0, h: 0, x: start.x, y: start.y };
    this.nodes.set(n.id, s);
    return s;
  }
}

function applyPin(s: SimNode, pin: Point | undefined): void {
  s.fx = pin ? pin.x : null;
  s.fy = pin ? pin.y : null;
  if (pin) {
    s.x = pin.x;
    s.y = pin.y;
  }
}

function collideRadius(d: SimNode): number {
  if (d.loose) return SHELF.collideRadius;
  if (d.kind === "observable") return half(d.w) + FORCES.observableCollidePadding;
  return FORCES.collideRadius[d.kind];
}

/** A group's cell: a square that grows with the square root of the nodes it draws (one for a collapsed group). */
function cellSize(g: VGroup): number {
  return Math.max(LAYOUT.minCell, LAYOUT.cellPerMember * Math.sqrt(g.collapsed ? 1 : g.members.length));
}

/** The largest groups first, by boards and then by what they draw: they lead the reading order. */
function byBoards(a: VGroup, b: VGroup): number {
  return b.boards - a.boards || b.members.length - a.members.length;
}

/** Boards first, by number, then observables by value: the shelf's order. */
function shelfOrder(a: VNode, b: VNode): number {
  if (a.board && b.board) return a.board.number - b.board.number;
  if (a.board || b.board) return a.board ? -1 : 1;
  return (a.obs?.value ?? "").localeCompare(b.obs?.value ?? "");
}

/** Where the groups' cells reach: from (0, 0) to this width and height (0 by 0 without groups). */
interface Grid {
  width: number;
  height: number;
}

/**
 * One cell per group, largest first, packed into rows about `LAYOUT.aspect` times wider than they
 * are tall in all; a collapsed group's slot, or its members', is its cell's middle.
 */
function placeGroups(view: ChartView, slots: Map<string, Point>): Grid {
  const groups = [...view.groups].sort(byBoards);
  const sizes = groups.map(cellSize);
  const area = sizes.reduce((sum, size) => sum + size * size, 0);
  const width = Math.max(sizes[0] ?? 0, Math.sqrt(area * LAYOUT.aspect));
  const at = { x: 0, y: 0, row: 0, right: 0 };
  groups.forEach((g, i) => {
    const size = sizes[i] ?? LAYOUT.minCell;
    if (at.x > 0 && at.x + size > width) Object.assign(at, { x: 0, y: at.y + at.row, row: 0 });
    const c = { x: at.x + half(size), y: at.y + half(size) };
    if (g.collapsed) slots.set(g.id, c);
    else g.members.forEach((m) => slots.set(m, c));
    at.x += size;
    at.row = Math.max(at.row, size);
    at.right = Math.max(at.right, at.x);
  });
  return { width: at.right, height: at.y + at.row };
}

/** Rows of `loose` nodes under the groups, at least as wide as they are (square-ish when narrower); returns the frame. */
function placeShelf(loose: readonly VNode[], grid: Grid, slots: Map<string, Point>): Shelf {
  const width = Math.max(grid.width, Math.ceil(Math.sqrt(loose.length)) * SHELF.colWidth);
  const perRow = Math.max(1, Math.floor(width / SHELF.colWidth));
  const x0 = SHELF.padding;
  const y0 = grid.height ? grid.height + SHELF.gapY : 0;
  loose.forEach((n, i) =>
    slots.set(n.id, {
      x: x0 + ((i % perRow) + MIDPOINT) * SHELF.colWidth,
      y: y0 + SHELF.paddingTop + (Math.floor(i / perRow) + MIDPOINT) * SHELF.rowHeight,
    }),
  );
  return {
    x: x0 - SHELF.padding,
    y: y0,
    width: Math.min(perRow, loose.length) * SHELF.colWidth + SHELF.padding + SHELF.padding,
    height: SHELF.paddingTop + Math.ceil(loose.length / perRow) * SHELF.rowHeight + SHELF.padding,
    boards: loose.filter((n) => n.kind === "board").length,
    observables: loose.filter((n) => n.kind === "observable").length,
  };
}

/** Where each node is pulled: its group's area in the grid, or its place on the shelf of nodes in no group. */
export function layoutPlan(view: ChartView): LayoutPlan {
  const slots = new Map<string, Point>();
  const grid = placeGroups(view, slots);
  const loose = view.nodes.filter((n) => !slots.has(n.id)).sort(shelfOrder);
  const shelf = loose.length ? placeShelf(loose, grid, slots) : null;
  return { slots, loose: new Set(loose.map((n) => n.id)), shelf };
}

/** Where each node is pulled (`layoutPlan`'s slots). */
export function slotsFor(view: ChartView): Map<string, Point> {
  return layoutPlan(view).slots;
}

function avg(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
}

/** A stable offset in [-range/2, range/2) from a string, so a node starts in the same place each time. */
function jitter(seed: string, range: number): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * HASH_MULTIPLIER + seed.charCodeAt(i)) | 0;
  return ((Math.abs(h) % JITTER_STEPS) / JITTER_STEPS - MIDPOINT) * range;
}
