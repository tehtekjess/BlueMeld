// Drawing the network map's fixed parts: the SVG helper, the arrowheads and glow, the layers,
// the band columns, and the nodes (badge, icon, label, count). Colours come from map.css, by class.

import type { Band, MapNode, NodeState } from "../types";
import {
  BAND_TILE,
  BAND_TITLES,
  COUNT_BADGE,
  DECIMALS,
  HALF,
  HEX_POINTS,
  NODE,
  numberOr,
  type World,
} from "./canvasModel";
import { appendIcon, type DeviceType } from "./devices";

const SVGNS = "http://www.w3.org/2000/svg";

/** SVG attributes; numbers are written as they print. */
export type SvgAttrs = Record<string, string | number>;

/** Create an SVG element with these attributes, appended to `parent` when one is given. */
export function el<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: SvgAttrs = {},
  parent?: Element,
): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (parent) parent.appendChild(e);
  return e;
}

/** The glow filter on travelling markers, and the arrowheads (plain, hot, a connection's, and in a line's colour). */
export function buildDefs(svg: SVGSVGElement): void {
  const defs = el("defs", {}, svg);
  const glow = el("filter", { id: "nm-glow", x: "-50%", y: "-50%", width: "200%", height: "200%" }, defs);
  el("feGaussianBlur", { stdDeviation: "4", result: "b" }, glow);
  const merge = el("feMerge", {}, glow);
  el("feMergeNode", { in: "b" }, merge);
  el("feMergeNode", { in: "SourceGraphic" }, merge);
  for (const [id, cls] of [
    ["nm-arrow", "nm-arrowhead"],
    ["nm-arrow-hot", "nm-arrowhead hot"],
    ["nm-arrow-edge", "nm-arrowhead edge"],
    ["nm-arrow-line", "nm-arrowhead line"],
  ] as const) {
    const marker = el(
      "marker",
      {
        id,
        viewBox: "0 0 10 10",
        refX: "9",
        refY: "5",
        markerWidth: "7",
        markerHeight: "7",
        orient: "auto-start-reverse",
      },
      defs,
    );
    el("path", { d: "M 0 0 L 10 5 L 0 10 z", class: cls }, marker);
  }
}

/** The background columns `world` has, and their titles (`titles` renames them) where they fit. */
export function drawBands(g: SVGGElement, titles: Partial<Record<Band, string>> | undefined, world: World): void {
  g.replaceChildren();
  const { inset, corner, titleY, titleLetterWidth } = BAND_TILE;
  const insets = inset + inset;
  for (const b of world.bands) {
    const x = b.x0;
    const w = b.x1 - b.x0;
    el(
      "rect",
      {
        x: x + inset,
        y: inset,
        width: Math.max(0, w - insets),
        height: world.height - insets,
        rx: corner,
        class: `nm-band-bg band-${b.band}`,
      },
      g,
    );
    const title = (titles?.[b.band] || BAND_TITLES[b.band]).toUpperCase();
    if (title.length * titleLetterWidth > w - insets) continue;
    const t = el(
      "text",
      { x: x + w * HALF, y: titleY, class: `nm-band-title band-${b.band}`, "text-anchor": "middle" },
      g,
    );
    t.textContent = title;
  }
}

/** A node's elements, kept so they can be updated in place. */
export interface NodeEl {
  g: SVGGElement;
  body: SVGGElement;
  /** What the body was last drawn for; it is rebuilt only when this changes. */
  bodyKey: string;
  halo: SVGCircleElement;
  label: SVGTextElement;
  badge: SVGGElement | null;
  /** The count the badge was last drawn for; it is redrawn only when the count changes. */
  badgeCount: number;
  node: MapNode;
}

/** Put a node's group at `at` (world units). */
export function placeNode(g: SVGGElement, [x, y]: readonly [number, number]): void {
  g.setAttribute("transform", `translate(${x.toFixed(DECIMALS.coord)},${y.toFixed(DECIMALS.coord)})`);
}

/** Show `heat` in a system's halo (0 to 1: how recently its last event was). A halo with none is not drawn
 * (map-canvas.css): it would show nothing, and each one drawn adds to every frame's work. */
export function heatHalo(halo: SVGCircleElement, heat: number): void {
  halo.style.setProperty("--heat", String(heat));
  halo.classList.toggle("cold", heat <= 0);
}

/** A node's group (focusable when it can be clicked), with its halo, body and label. */
export function createNodeElements(parent: SVGGElement, n: MapNode, focusable: boolean): NodeEl {
  const g = el("g", { class: "nm-node", "data-id": n.id, tabindex: focusable ? 0 : -1 }, parent);
  const halo = el("circle", { r: NODE.radius + NODE.haloExtra, class: "nm-halo" }, g);
  const body = el("g", { class: "nm-body" }, g);
  const label = el("text", { y: NODE.radius + NODE.labelGap, "text-anchor": "middle", class: "nm-label" }, g);
  return { g, body, bodyKey: "", halo, label, badge: null, badgeCount: -1, node: n };
}

/** The badge: a disc (a hexagon for adversary infrastructure) with the device icon and a
 * status pip. Rebuilt only when the band or device changes. */
export function drawNodeBody(ne: NodeEl, device: DeviceType): void {
  const n = ne.node;
  const hex = n.band === "red";
  const placeholder = n.kind === "placeholder";
  const key = `${hex ? "hex" : "disc"}|${placeholder ? "ph" : ""}|${device.icon}`;
  if (key === ne.bodyKey) return;
  ne.bodyKey = key;
  ne.body.replaceChildren();
  const cls = `nm-shape${placeholder ? " placeholder" : ""}`;
  if (hex) el("polygon", { points: HEX_POINTS, class: cls }, ne.body);
  else el("circle", { r: NODE.radius, class: cls }, ne.body);
  const scale = NODE.iconPx / NODE.iconGrid;
  const shift = -NODE.iconPx * HALF;
  const icon = el(
    "g",
    { class: "nm-icon", transform: `translate(${shift},${shift}) scale(${scale.toFixed(DECIMALS.scale)})` },
    ne.body,
  );
  appendIcon(icon, device.icon);
  const pip = NODE.radius * NODE.pipOffset;
  el("circle", { cx: pip, cy: pip, r: NODE.pipRadius, class: "nm-pip" }, ne.body);
}

/** What a node is marked as besides its own data: found by the search, picked for a merge, or inside a collapsed
 * subnet (hidden: its subnet's summary stands for it). */
export interface NodeMarks {
  highlighted: boolean;
  selected: boolean;
  hidden?: boolean;
}

/** The class each mark adds to a node's group. */
export const MARK_CLASS = Object.freeze({ highlighted: "hl", selected: "sel", hidden: "nm-hidden" });

/** The node group's classes: band, kind, device and state, and whether it is highlighted,
 * selected, hidden, or a guest of another system. */
export function nodeClass(n: MapNode, device: DeviceType, state: NodeState, marks: NodeMarks): string {
  const hl = marks.highlighted ? ` ${MARK_CLASS.highlighted}` : "";
  const sel = marks.selected ? ` ${MARK_CLASS.selected}` : "";
  const hidden = marks.hidden ? ` ${MARK_CLASS.hidden}` : "";
  const guest = n.runs_on_id ? " guest" : "";
  return `nm-node band-${n.band} kind-${n.kind} device-${device.key} state-${state}${hl}${sel}${guest}${hidden}`;
}

/** What a screen reader announces for a node. */
export function nodeAriaLabel(n: MapNode, device: DeviceType, state: NodeState): string {
  return `${n.label}: ${device.label}, ${n.band} space${state !== "untouched" ? `, ${state}` : ""}`;
}

/** The investigation count at the node's top right (none when it has no investigations), redrawn only when it
 * changes. */
export function drawCountBadge(ne: NodeEl): void {
  const count = numberOr(ne.node.investigations, 0);
  if (count === ne.badgeCount) return;
  ne.badgeCount = count;
  ne.badge?.remove();
  ne.badge = null;
  if (count <= 0) return;
  const wide = count > COUNT_BADGE.narrowMax;
  const b = el(
    "g",
    { class: "nm-badge", transform: `translate(${NODE.radius * COUNT_BADGE.dx},${NODE.radius * COUNT_BADGE.dy})` },
    ne.g,
  );
  el(
    "rect",
    {
      x: COUNT_BADGE.rectX,
      y: COUNT_BADGE.rectY,
      width: wide ? COUNT_BADGE.wideWidth : COUNT_BADGE.width,
      height: COUNT_BADGE.height,
      rx: COUNT_BADGE.corner,
    },
    b,
  );
  const t = el(
    "text",
    { x: wide ? COUNT_BADGE.wideTextX : COUNT_BADGE.textX, y: COUNT_BADGE.textY, "text-anchor": "middle" },
    b,
  );
  t.textContent = String(count);
  ne.badge = b;
}

/** The drawing layers, bottom to top. */
export interface Layers {
  bands: SVGGElement;
  subnets: SVGGElement;
  frames: SVGGElement;
  static: SVGGElement;
  lines: SVGGElement;
  edges: SVGGElement;
  trails: SVGGElement;
  anim: SVGGElement;
  /** Collapsed subnets' summary nodes. */
  summaries: SVGGElement;
  nodes: SVGGElement;
  fx: SVGGElement;
}

/** One group per layer, in the viewport. */
export function buildLayers(viewport: SVGGElement): Layers {
  const layer = (name: keyof Layers) => el("g", { class: `nm-layer nm-${name}` }, viewport);
  // Appended in this order, so later layers draw on top.
  return {
    bands: layer("bands"),
    subnets: layer("subnets"),
    frames: layer("frames"),
    static: layer("static"),
    lines: layer("lines"),
    edges: layer("edges"),
    trails: layer("trails"),
    anim: layer("anim"),
    summaries: layer("summaries"),
    nodes: layer("nodes"),
    fx: layer("fx"),
  };
}
