// Drawing the computed lines on the network map: TTP reports (source to target, coloured by
// actor, drafts dashed), COP actor TTPs, and the hunters' events layer. A line to a system inside a
// collapsed subnet ends at the subnet's summary (canvasCollapse.ts says which lines merge there).

import type { MapLine } from "../types";
import { actorColor } from "../format";
import {
  classToken,
  curve,
  DECIMALS,
  fanBend,
  LINE,
  lineTitle,
  logWidth,
  NODE,
  numberOr,
  type Anchor,
} from "./canvasModel";
import { el, type SvgAttrs } from "./canvasDraw";
import { mergeLines, type DrawnLine } from "./canvasCollapse";
import { SUMMARY } from "./canvasSummary";

/** Which computed lines to draw. */
export interface LineOptions {
  /** TTP reports; on unless false. */
  ttp?: boolean;
  /** The hunters' events layer; off unless true. */
  events?: boolean;
  /** COP actor TTPs; on unless false. */
  actor_ttps?: boolean;
  /** Only this actor's lines (events lines are never filtered). */
  actorFilter?: string | null;
}

/** A line as a click reports it. An events line merged between collapsed subnets names the two places it joins, as
 * drawn (a summary's subnet, or a system): its own ends are only those of the first line merged into it. */
export interface ClickedLine extends MapLine {
  readonly ends?: readonly [string, string];
}

export interface LineDrawing {
  lines: readonly MapLine[];
  opts: LineOptions;
  /** Where a line to this system ends, when the system is on the map. */
  anchorAt: (id: string | null) => Anchor | undefined;
  onLineClick?: (line: ClickedLine, ev: MouseEvent) => void;
  /** Keep a drawn shape on the anchors it follows: `redraw` runs when any of `ids` moves. */
  follow: (ids: readonly string[], redraw: () => void) => void;
}

interface LineContext extends Pick<LineDrawing, "onLineClick" | "follow" | "anchorAt"> {
  /** Lines drawn so far between each pair of anchors, so parallel lines fan out. */
  pairCount: Map<string, number>;
  /** The busiest events line's count, which gets the widest stroke. */
  busiest: number;
}

/** The lines the options show. */
function shown(lines: readonly MapLine[], opts: LineOptions): MapLine[] {
  const show: Record<MapLine["layer"], boolean> = {
    ttp: opts.ttp !== false,
    events: opts.events === true,
    actor_ttps: opts.actor_ttps !== false,
  };
  return lines.filter(
    (l) => show[l.layer] && !(opts.actorFilter && l.layer !== "events" && (l.actor?.id || "") !== opts.actorFilter),
  );
}

/** Redraw the computed lines into `g`. */
export function drawLines(g: SVGGElement, { lines, opts, anchorAt, onLineClick, follow }: LineDrawing): void {
  g.replaceChildren();
  const drawn = mergeLines(shown(lines, opts), (id) => anchorAt(id)?.id ?? id);
  const busiest = Math.max(1, ...drawn.filter((l) => l.layer === "events").map((l) => numberOr(l.count, 1)));
  const ctx: LineContext = { anchorAt, onLineClick, follow, pairCount: new Map(), busiest };
  for (const l of drawn) drawLine(g, l, ctx);
}

function drawLine(g: SVGGElement, l: DrawnLine, ctx: LineContext): void {
  const b = ctx.anchorAt(l.to);
  const a = ctx.anchorAt(l.from);
  const events = l.layer === "events";
  const color = events ? "" : actorColor(l.actor?.id, l.actor?.is_default);
  const title = lineTitle(l);
  if (a && b) {
    if (!inOneSummary(a, b)) drawPair(g, { l, a, b, color, title }, ctx);
  }
  // No known source: a ring on the target.
  else if (b && !events) drawRing(g, { l, b, color, title }, ctx);
  if (!events) drawAffected(g, l, color, ctx);
}

/** Whether both ends are in one collapsed subnet, whose summary stands for both: no line is drawn between them. */
function inOneSummary(a: Anchor, b: Anchor): boolean {
  return a.isSummary && a.id === b.id;
}

interface Drawn {
  l: DrawnLine;
  color: string;
  title: string;
}

/** A curve between two anchors, ending at their edges. */
function pairPath(a: Anchor, b: Anchor, bend: number): string {
  const [pa, pb] = [a.at(), b.at()];
  return curve(pa, pb, { bend, trimA: a.trim(pb), trimB: b.trim(pa) + 1 });
}

function drawPair(g: SVGGElement, { l, a, b, color, title }: Drawn & { a: Anchor; b: Anchor }, ctx: LineContext): void {
  const key = [a.id, b.id].sort().join("|");
  const n = numberOr(ctx.pairCount.get(key), 0);
  ctx.pairCount.set(key, n + 1);
  const bend = fanBend(n);
  const attrs: SvgAttrs = {
    d: pairPath(a, b, bend),
    class: `nm-line layer-${classToken(l.layer)}${l.draft ? " draft" : ""}`,
  };
  if (l.layer === "events") {
    const width = logWidth(numberOr(l.count, 1), ctx.busiest, {
      min: LINE.eventsMinWidth,
      range: LINE.eventsWidthRange,
    });
    attrs["stroke-width"] = width.toFixed(DECIMALS.width);
  } else {
    attrs.stroke = color;
    attrs["marker-end"] = "url(#nm-arrow-line)";
    attrs.color = color;
  }
  const path = el("path", attrs, g);
  el("title", {}, path).textContent = title;
  listen(path, l.merged ? { ...l, ends: [a.label, b.label] } : l, ctx.onLineClick);
  ctx.follow([a.id, b.id], () => path.setAttribute("d", pairPath(a, b, bend)));
}

/** The ring around a target with no known source: a circle around a system, a rounded box around a summary. */
function placeRing(ring: SVGElement, b: Anchor): void {
  const [x, y] = b.at();
  if (!b.isSummary) {
    ring.setAttribute("cx", String(x));
    ring.setAttribute("cy", String(y));
    return;
  }
  const [hw, hh] = b.half;
  const pad = SUMMARY.lineGap + LINE.ringExtra;
  ring.setAttribute("x", String(x - hw - pad));
  ring.setAttribute("y", String(y - hh - pad));
  ring.setAttribute("width", String(hw + pad + hw + pad));
  ring.setAttribute("height", String(hh + pad + hh + pad));
}

function ringShape(g: SVGGElement, b: Anchor, cls: string): SVGElement {
  if (!b.isSummary) return el("circle", { r: NODE.radius + LINE.ringExtra, class: cls }, g);
  return el("rect", { rx: SUMMARY.corner + LINE.ringExtra, class: cls }, g);
}

function drawRing(g: SVGGElement, { l, b, color, title }: Drawn & { b: Anchor }, ctx: LineContext): void {
  const ring = ringShape(g, b, `nm-line-ring${l.draft ? " draft" : ""}`);
  ring.setAttribute("stroke", color);
  placeRing(ring, b);
  el("title", {}, ring).textContent = title;
  listen(ring, l, ctx.onLineClick);
  ctx.follow([b.id], () => placeRing(ring, b));
}

/** A dotted ring on each affected system that shows (a collapsed subnet's summary counts its states instead). */
function drawAffected(g: SVGGElement, l: MapLine, color: string, ctx: LineContext): void {
  for (const id of l.affected ?? []) {
    const n = ctx.anchorAt(id);
    if (!n || n.isSummary) continue;
    const [x, y] = n.at();
    const ring = el(
      "circle",
      { cx: x, cy: y, r: NODE.radius + LINE.affectedExtra, class: "nm-line-affected", stroke: color },
      g,
    );
    ctx.follow([n.id], () => {
      const [cx, cy] = n.at();
      ring.setAttribute("cx", String(cx));
      ring.setAttribute("cy", String(cy));
    });
  }
}

function listen(target: SVGElement, l: ClickedLine, onLineClick: LineDrawing["onLineClick"]): void {
  if (onLineClick) target.addEventListener("click", (e) => onLineClick(l, e));
}
