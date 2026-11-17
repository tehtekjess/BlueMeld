// Moving what is drawn to where the simulation put it: nodes, line ends, labels, group outlines,
// group labels and badges. Runs on every tick of the simulation and after a drag.

import { polygonHull } from "d3-polygon";
import { curveCatmullRomClosed, line } from "d3-shape";
import type { Badge, LabelBox, Layers, SimNode } from "./chartTypes";
import { LABEL_BADGE_PREFIX } from "./drawBadges";
import { BADGE, EDGE_LABEL_DY, GROUP_LABEL, HULL, OFFSCREEN, coord, half } from "./geometry";
import type { VEdge, VGroup, VNode } from "./model";

/** What positioning reads: the layers, the simulation's nodes, and the group label boxes it updates. */
export interface PositionContext {
  layers: Layers;
  nodes: ReadonlyMap<string, SimNode>;
  labelBoxes: Map<string, LabelBox>;
}

const hullLine = line().curve(curveCatmullRomClosed.alpha(HULL.curveAlpha));

/** Moves everything drawn to the simulation's current positions. */
export function positionAll(ctx: PositionContext): void {
  const { layers, nodes } = ctx;
  const pos = (id: string): SimNode | undefined => nodes.get(id);
  layers.nodes.selectAll<SVGGElement, VNode>("g.lc-node").attr("transform", (d) => {
    const n = pos(d.id);
    return n ? `translate(${coord(n.x).toFixed(1)},${coord(n.y).toFixed(1)})` : "";
  });
  layers.edges
    .selectAll<SVGLineElement, VEdge>("line")
    .attr("x1", (d) => coord(pos(d.a)?.x))
    .attr("y1", (d) => coord(pos(d.a)?.y))
    .attr("x2", (d) => coord(pos(d.b)?.x))
    .attr("y2", (d) => coord(pos(d.b)?.y));
  layers.elabels
    .selectAll<SVGTextElement, VEdge>("text")
    .attr("x", (d) => half(coord(pos(d.a)?.x) + coord(pos(d.b)?.x)))
    .attr("y", (d) => half(coord(pos(d.a)?.y) + coord(pos(d.b)?.y)) + EDGE_LABEL_DY);
  layers.hulls.selectAll<SVGPathElement, VGroup>("path").attr("d", (g) => hullPath(g, nodes));
  layers.glabels
    .selectAll<SVGGElement, VGroup>("g.lc-glabel")
    .attr("transform", (g) => placeGroupLabel(g, nodes, ctx.labelBoxes));
  layers.badges
    .selectAll<SVGGElement, Badge>("g.lc-qb")
    .attr("transform", (b) => badgeTransform(b, nodes, ctx.labelBoxes));
}

/** The outline round a group's members: the hull of their padded boxes, smoothed. */
function hullPath(g: VGroup, nodes: ReadonlyMap<string, SimNode>): string {
  const pts: [number, number][] = [];
  for (const id of g.members) {
    const n = nodes.get(id);
    if (!n) continue;
    const x = coord(n.x);
    const y = coord(n.y);
    const hw = half(n.w) + HULL.padding;
    const hh = half(n.h) + HULL.padding;
    pts.push([x - hw, y - hh], [x + hw, y - hh], [x + hw, y + hh], [x - hw, y + hh]);
  }
  const hull = pts.length >= HULL.minPoints ? polygonHull(pts) : null;
  return hull ? (hullLine(hull) ?? "") : "";
}

/** Puts a group's label above its top-left member, and records where it went. */
function placeGroupLabel(g: VGroup, nodes: ReadonlyMap<string, SimNode>, boxes: Map<string, LabelBox>): string {
  let minY = Infinity;
  let minX = Infinity;
  for (const id of g.members) {
    const n = nodes.get(id);
    if (!n) continue;
    minY = Math.min(minY, coord(n.y) - half(n.h));
    minX = Math.min(minX, coord(n.x) - half(n.w));
  }
  if (!Number.isFinite(minX)) return OFFSCREEN;
  const x = minX - GROUP_LABEL.offsetX;
  const y = minY - GROUP_LABEL.offsetY;
  boxes.set(g.id, { ...boxes.get(g.id), x, y });
  return `translate(${x},${y})`;
}

/** A badge sits on its node's top-right corner, or just right of its group's label. */
function badgeTransform(b: Badge, nodes: ReadonlyMap<string, SimNode>, boxes: ReadonlyMap<string, LabelBox>): string {
  if (b.node.startsWith(LABEL_BADGE_PREFIX)) {
    const box = boxes.get(b.node.slice(LABEL_BADGE_PREFIX.length));
    if (box?.x === undefined || box.y === undefined) return OFFSCREEN;
    const width = box.width ?? BADGE.labelWidthFallback;
    return `translate(${box.x + width + BADGE.labelGap},${box.y + BADGE.labelDrop})`;
  }
  const n = nodes.get(b.node);
  if (!n) return OFFSCREEN;
  return `translate(${coord(n.x) + half(n.w) - BADGE.nodeInset},${coord(n.y) - half(n.h) + BADGE.nodeInset})`;
}
