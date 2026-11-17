// The network map's model and layout: the world's size, the geometry of its shapes (a tile's handles and a
// collapsed subnet's summary keep theirs in canvasTiles.ts and canvasSummary.ts), zoom and camera limits, and the
// maths that places things. Pure functions only (no DOM).

import type { Band, BandColumn, MapLine, MapNode, MapWorld } from "../types";

/** The world a map is drawn in, in SVG units: its size and each band's column. Node positions are fractions of it. */
export type World = Readonly<{ width: number; height: number; bands: readonly Readonly<BandColumn>[] }>;

/** The smallest world, every map's before maps grew: what a map without a world of its own (a replay or COP release
 * stored before then) is drawn in. A map's own world comes with its data (`mapWorld`). */
export const DEFAULT_WORLD: World = Object.freeze({
  width: 1600,
  height: 1000,
  bands: Object.freeze([
    Object.freeze({ band: "red", x0: 0, x1: 496 }),
    Object.freeze({ band: "grey", x0: 496, x1: 1040 }),
    Object.freeze({ band: "blue", x0: 1040, x1: 1600 }),
  ] as const),
});

/** The map's world as the data gives it, or the smallest when it gives none (or one without a size or bands). */
export function mapWorld(world: MapWorld | null | undefined): World {
  if (!world || !(world.width > 0 && world.height > 0) || !Array.isArray(world.bands)) return DEFAULT_WORLD;
  return world;
}

/** A point in world units. */
export type Point = readonly [number, number];

/** Where a line or an edge ends: a system's badge, or the summary of the collapsed subnet the system sits in. */
export interface Anchor {
  /** The system's id, or the summary's. */
  readonly id: string;
  /** What it is called: the system's label, or the summary's subnet. */
  readonly label: string;
  /** A collapsed subnet's summary rather than a system. */
  readonly isSummary: boolean;
  /** Half its width and height: a badge's radius, or half a summary's box. */
  readonly half: Point;
  /** The space it is drawn in: the system's, or the column of the summary's tile. */
  readonly band: Band;
  /** Where it is now, in world units (it moves while people drag). */
  at: () => Point;
  /** How far before its centre a line coming from `from` stops: at the badge's or the box's edge. */
  trim: (from: Point) => number;
}

/** Halves: midpoints and centres. */
export const HALF = 0.5;

/** A node's badge and what is drawn around it, in world units. */
export const NODE = Object.freeze({
  /** Radius of the badge; lines stop at its edge so arrowheads stay visible. */
  radius: 18,
  /** Adversary infrastructure draws as a hexagon this much wider than the disc. */
  hexExtra: 2,
  /** Side of the device icon. */
  iconPx: 19,
  /** Every icon is drawn on a 24-unit grid (lucide). */
  iconGrid: 24,
  /** The recency halo reaches this far beyond the badge. */
  haloExtra: 12,
  /** The label's baseline sits this far below the badge. */
  labelGap: 15,
  /** Longer labels are cut short, with an ellipsis. */
  labelMaxChars: 24,
  /** The status pip sits right and down, at this share of the radius. */
  pipOffset: 0.72,
  pipRadius: 5.2,
  /** Lines and trails end this far outside the badge. */
  lineGap: 3,
});

/** Lines end at a node's badge, not its centre. */
export const TRIM = NODE.radius + NODE.lineGap;

/** The investigation count at a node's top right, a pill that widens past nine. */
export const COUNT_BADGE = Object.freeze({
  /** Offset from the node's centre, as shares of the radius. */
  dx: 0.62,
  dy: -0.92,
  rectX: -1,
  rectY: -7,
  height: 13,
  corner: 6.5,
  width: 13,
  wideWidth: 18,
  textX: 5.5,
  wideTextX: 8,
  textY: 3,
  /** Counts above this get the wide pill. */
  narrowMax: 9,
});

/** Whether two worlds are the same size with the same band columns. */
export function sameWorld(a: World, b: World): boolean {
  const sameBand = (x: Readonly<BandColumn>, i: number) => {
    const y = b.bands[i];
    return x.band === y?.band && x.x0 === y.x0 && x.x1 === y.x1;
  };
  return a.width === b.width && a.height === b.height && a.bands.length === b.bands.length && a.bands.every(sameBand);
}

/** Each band's column's title. */
export const BAND_TITLES: Readonly<Record<Band, string>> = Object.freeze({
  red: "Red space",
  grey: "Grey space",
  blue: "Blue space",
});

/** A band's background tile and title. */
export const BAND_TILE = Object.freeze({
  inset: 6,
  corner: 22,
  titleY: 40,
  /**
   * About how wide a title letter is, in world units (15 px bold, 0.16em spacing). A column narrower
   * than its title, such as a sliver at a cropped replay's edge, shows none.
   */
  titleLetterWidth: 12.5,
});

/** A subnet's tile around its systems, in each column they sit in. */
export const SUBNET_TILE = Object.freeze({
  pad: 40,
  topExtra: 4,
  /** Headroom for a host frame inside the tile, so the tile's label stays readable. */
  frameHeadroom: 16,
  bottomExtra: 8,
  corner: 18,
  labelDx: 12,
  labelDy: 16,
  /** Longer labels are cut short, with an ellipsis. The layout leaves each tile room for its label. */
  labelMaxChars: 40,
  /** The label's 11px monospace is about this wide a character; a tile is at least as wide as its label, with
   * `labelEndPad` to spare (environment/map_layout.py leaves the same room). */
  labelCharWidth: 6.6,
  labelEndPad: 12,
});

/** How wide a subnet tile must be for its label, in world units. */
export function tileLabelWidth(label: string): number {
  return SUBNET_TILE.labelDx + label.length * SUBNET_TILE.labelCharWidth + SUBNET_TILE.labelEndPad;
}

/** A system's cell in the layout, in world units (environment/map_layout.py CELL_WIDTH and CELL_HEIGHT, from the
 * map_geometry.json both sides share): the least distance between neighbouring systems of a tile, across and down. */
export const LAYOUT_CELL = Object.freeze({ width: 80, height: 80 });

/** The frame around a host and the guests (VMs, containers) placed next to it. */
export const HOST_FRAME = Object.freeze({
  /** A guest joins the frame from within this many columns or rows of its tile's grid of a system in it: the next
   * column or row, and not the one after. */
  reachCells: 1.5,
  /** A frame reaches `pad` + `topExtra` above its topmost system (room for its label, clear of the count badge) and
   * `pad` + `bottomExtra` below its lowest (past the system's label): 74 units for one row, so frames on neighbouring
   * rows, a cell (80 units, environment/map_layout.py CELL_HEIGHT) apart, keep 6 units between them. */
  pad: 32,
  topExtra: 4,
  bottomExtra: 6,
  corner: 12,
  labelDx: 8,
  labelDy: 11,
  /** A guest placed elsewhere gets a gently curved "runs on" line instead. */
  runsOnBend: 0.08,
});

/** Computed lines: TTP reports, COP actor TTPs and the hunters' events layer. */
export const LINE = Object.freeze({
  bend: 0.14,
  /** Parallel lines between one pair fan out by this much bend each. */
  bendStep: 0.09,
  /** A report with no known source rings its target at this distance outside the badge. */
  ringExtra: 7,
  affectedExtra: 5,
  /** Event lines thicken with their count, logarithmically, up to the busiest pair. */
  eventsMinWidth: 1,
  eventsWidthRange: 2.6,
});

/** Parallel lines alternate between the two sides of the straight line. */
const SIDES = 2;

/** Stored edges: live connections and links, and static trusts. */
export const EDGE = Object.freeze({ bend: 0.12, staticBend: 0.05, minWidth: 1.2, widthRange: 3.2 });

/** Play mode: trails, travelling markers, ripples and pulses. */
export const PLAY = Object.freeze({
  bend: 0.18,
  markerRadius: 6,
  firstContactMarkerRadius: 8,
  rippleMs: 1400,
  pulseMs: 1500,
  pulseStaggerMs: 380,
});

/** Pan and zoom, and fitting the camera to a set of nodes. */
export const ZOOM = Object.freeze({
  /** The furthest out the zoom goes, unless the whole world needs further: then to `fitOutShare` of the scale that
   * fits it. */
  min: 0.2,
  fitOutShare: 0.5,
  max: 8,
  /** Labels show while a badge is at least this many screen pixels across; smaller, only highlighted labels show. */
  labelMinBadgePx: 20,
  /** World units kept around the nodes a fit frames. */
  fitPadding: 90,
  /** A fit never frames less of the world than this. */
  fitMinWidth: 520,
  fitMinHeight: 340,
  /** Screen pixels a fit always has to work with. */
  minViewWidth: 200,
  minViewHeight: 100,
  /** A fit never zooms in further than this, and leaves a small margin. */
  fitMaxScale: 4,
  fitMargin: 0.96,
  /** The right-hand inset (the device key) only applies to screens wider than this. */
  insetRightFromPx: 700,
  cameraMs: 650,
  /** A zoom button or a double-click zooms by this factor (in), or by its inverse (out). */
  step: 1.3,
});

/** Dragging a system, a selection or a tile: a press that moves less than this is a click. Positions stay inside the
 * map's world, and each system inside its own band's column, its centre `bandInset` world units clear of a
 * neighbouring column, so its badge stays in its space (reclassifying moves it to another). */
export const DRAG = Object.freeze({ clickDistancePx: 3, minShare: 0.01, maxShare: 0.99, bandInset: NODE.radius });

/** The node tooltip, in screen pixels. */
export const TOOLTIP = Object.freeze({ width: 220, dx: 16, dy: -14, minTop: 8, maxIdentifiers: 4, iconPx: 13 });

/** Decimal places written into SVG attributes. */
export const DECIMALS = Object.freeze({ coord: 1, hex: 2, width: 2, scale: 4 });

const MS_PER_HOUR = 3_600_000;
/** The recency halo: brightest for the last hour, fading over three days. */
const HEAT_BY_AGE: readonly { underHours: number; heat: number }[] = Object.freeze([
  { underHours: 1, heat: 1 },
  { underHours: 24, heat: 0.7 },
  { underHours: 72, heat: 0.4 },
]);
const HEAT_OLD = 0.15;

/** A curve's control point sits off the midpoint by `bend` times the chord; its ends are trimmed
 * only when the chord is this much longer than the trims. */
const CURVE = Object.freeze({ bend: 0.18, minChordToTrim: 1.3 });

/** Corners of the hexagon drawn for adversary infrastructure. */
const HEX_CORNERS = 6;

/** The hexagon drawn for adversary infrastructure (so it reads without colour), as SVG points,
 * from the top corner clockwise. */
export const HEX_POINTS = Array.from({ length: HEX_CORNERS }, (_, i) => {
  const a = ((Math.PI + Math.PI) / HEX_CORNERS) * i - Math.PI * HALF;
  const r = NODE.radius + NODE.hexExtra;
  return `${(Math.cos(a) * r).toFixed(DECIMALS.hex)},${(Math.sin(a) * r).toFixed(DECIMALS.hex)}`;
}).join(" ");

/** `n`, or `fallback` when `n` is missing, zero or NaN (what `n || fallback` gives). */
export function numberOr(n: number | undefined, fallback: number): number {
  return n === undefined || n === 0 || Number.isNaN(n) ? fallback : n;
}

/** A data value as a kebab-case class-name part: "first_contact" → "first-contact". */
export function classToken(value: string): string {
  return value.replace(/_/g, "-");
}

/** A node's position in `world`'s units. */
export function worldPos(n: { x: number; y: number }, world: World): [number, number] {
  return [n.x * world.width, n.y * world.height];
}

/** A dragged position as a share of a world `size` wide (or tall), kept just inside its edges. */
export function clampShare(world: number, size: number): number {
  return Math.max(DRAG.minShare, Math.min(DRAG.maxShare, world / size));
}

export interface CurveOptions {
  /** How far the control point sits off the chord, as a share of its length. */
  bend?: number;
  /** World units cut off the start and the end, along the curve. */
  trimA?: number;
  trimB?: number;
}

/** A quadratic curve from a to b (an SVG path); `trimA`/`trimB` pull the ends back along the
 * curve's tangent so it starts and ends at the node badges instead of their centres. */
export function curve(a: Point, b: Point, { bend = CURVE.bend, trimA = 0, trimB = 0 }: CurveOptions = {}): string {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const c: Point = [(a[0] + b[0]) * HALF - dy * bend, (a[1] + b[1]) * HALF + dx * bend];
  const trimmed = Math.hypot(dx, dy) > (trimA + trimB) * CURVE.minChordToTrim;
  const start = trimmed ? pullToward(a, c, trimA) : a;
  const end = trimmed ? pullToward(b, c, trimB) : b;
  return `M${coord(start)} Q${coord(c)} ${coord(end)}`;
}

function pullToward(p: Point, toward: Point, distance: number): Point {
  const l = Math.hypot(toward[0] - p[0], toward[1] - p[1]) || 1;
  return [p[0] + ((toward[0] - p[0]) / l) * distance, p[1] + ((toward[1] - p[1]) / l) * distance];
}

function coord(p: Point): string {
  return `${p[0].toFixed(DECIMALS.coord)},${p[1].toFixed(DECIMALS.coord)}`;
}

/** The bend of the n-th line between one pair of nodes: the first follows the usual curve, the
 * rest fan out to alternating sides. */
export function fanBend(n: number): number {
  return LINE.bend + Math.ceil(n / SIDES) * LINE.bendStep * (n % SIDES !== 0 ? -1 : 1);
}

/** Stroke width for a count, on a log scale from `min` up to `min + range` for the busiest. */
export function logWidth(count: number, busiest: number, { min, range }: { min: number; range: number }): number {
  return min + (range * Math.log1p(count)) / Math.log1p(busiest);
}

/** A line's tooltip: the events it stands for, or the TTP report and its actor. */
export function lineTitle(l: MapLine): string {
  if (l.layer === "events") {
    const n = numberOr(l.count, 1);
    return `${n} event${n === 1 ? "" : "s"}: ${(l.kinds ?? []).join(", ")}`;
  }
  const key = l.key ? l.key + " " : "";
  const actor = l.actor ? " · " + l.actor.name : "";
  const draft = l.draft ? " (draft)" : "";
  return `${key}${l.attack_id || ""} ${l.technique_name || ""}${actor}${draft}`.trim();
}

/** How warm a node's halo is (0 to 1), from how long ago its last event was. */
export function recencyHeat(lastEventAt: string | null | undefined, now: number): number {
  if (!lastEventAt) return 0;
  const hours = (now - new Date(lastEventAt).getTime()) / MS_PER_HOUR;
  return HEAT_BY_AGE.find((s) => hours < s.underHours)?.heat ?? HEAT_OLD;
}

/** A label cut to `max` characters, the last an ellipsis: by default short enough to sit under a badge. */
export function shortLabel(label: string, max: number = NODE.labelMaxChars): string {
  return label.length > max ? label.slice(0, max - 1) + "…" : label;
}

/** A rectangle in world units. */
export interface Bounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** All of `world`. */
export function worldBounds(world: World): Bounds {
  return { x0: 0, y0: 0, x1: world.width, y1: world.height };
}

/** The smallest rectangle around these points, grown by `pad` on every side. */
export function boundsOf(points: readonly Point[], pad: number): Bounds {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return {
    x0: Math.min(...xs) - pad,
    y0: Math.min(...ys) - pad,
    x1: Math.max(...xs) + pad,
    y1: Math.max(...ys) + pad,
  };
}

/** What a fit frames for these nodes: their bounds, never smaller than the fit's minimum; all of `world` for none. */
export function fitBounds(nodes: readonly MapNode[], padding: number, world: World): Bounds {
  if (!nodes.length) return worldBounds(world);
  const b = boundsOf(
    nodes.map((n) => worldPos(n, world)),
    padding,
  );
  const [x0, x1] = atLeast(b.x0, b.x1, ZOOM.fitMinWidth);
  const [y0, y1] = atLeast(b.y0, b.y1, ZOOM.fitMinHeight);
  return { x0, y0, x1, y1 };
}

function atLeast(lo: number, hi: number, size: number): [number, number] {
  if (hi - lo >= size) return [lo, hi];
  const c = (lo + hi) * HALF;
  return [c - size * HALF, c + size * HALF];
}

/** The screen the camera fits into, in pixels, with room kept for overlays. */
export interface Viewport {
  width: number;
  height: number;
  insetTop: number;
  insetRight: number;
}

/** The room kept on the viewport's right for an overlay (the device key): none on a screen too narrow to spare it. */
export function insetRightOf(view: Viewport): number {
  return view.width > ZOOM.insetRightFromPx ? view.insetRight : 0;
}

/** The zoom transform (scale `k`, then translate `x`, `y`) that frames `b` in the viewport. */
export function fitTransform(b: Bounds, view: Viewport): { k: number; x: number; y: number } {
  const h = Math.max(ZOOM.minViewHeight, view.height - view.insetTop);
  const w = Math.max(ZOOM.minViewWidth, view.width - insetRightOf(view));
  const k = Math.min(w / (b.x1 - b.x0), h / (b.y1 - b.y0), ZOOM.fitMaxScale) * ZOOM.fitMargin;
  return { k, x: w * HALF - k * ((b.x0 + b.x1) * HALF), y: view.insetTop + h * HALF - k * ((b.y0 + b.y1) * HALF) };
}

/** The furthest out the camera zooms: far enough to see all of `world` in `view`. */
export function minScale(world: World, view: Viewport): number {
  return Math.min(ZOOM.min, fitTransform(worldBounds(world), view).k * ZOOM.fitOutShare);
}

/** Whether labels show at zoom `k`: while a system's badge is big enough on screen to read them by. */
export function labelsShown(k: number): boolean {
  return k * (NODE.radius + NODE.radius) >= ZOOM.labelMinBadgePx;
}

/** The middle of a screen of this size. */
export function centreOf(size: { width: number; height: number }): Point {
  return [size.width * HALF, size.height * HALF];
}

/** A zoom by `factor` about the point `about` (screen pixels: the viewport's centre for a zoom button, the pointer
 * for a double-click), which stays where it is; from `minK` (the zoom-out limit) to `ZOOM.max`. */
export function zoomAbout(
  t: { k: number; x: number; y: number },
  factor: number,
  about: Point,
  minK: number = ZOOM.min,
): { k: number; x: number; y: number } {
  const k = Math.max(minK, Math.min(ZOOM.max, t.k * factor));
  const [cx, cy] = about;
  return { k, x: cx - ((cx - t.x) / t.k) * k, y: cy - ((cy - t.y) / t.k) * k };
}

/** The camera after the world changes `from` one size `to` another: the same zoom, and the same share of the world
 * under the viewport's centre, so a map that grew still shows about the part that was in view. */
export function keepView(
  t: { k: number; x: number; y: number },
  { from, to }: { from: World; to: World },
  size: { width: number; height: number },
): { k: number; x: number; y: number } {
  const cx = size.width * HALF;
  const cy = size.height * HALF;
  const sx = (cx - t.x) / t.k / from.width;
  const sy = (cy - t.y) / t.k / from.height;
  return { k: t.k, x: cx - sx * to.width * t.k, y: cy - sy * to.height * t.k };
}

/** Ease in and out (quadratic), for a marker travelling along an edge; `t` runs from 0 to 1. */
export function easeInOut(t: number): number {
  if (t < HALF) {
    const s = t + t;
    return s * s * HALF;
  }
  const r = 1 - t + (1 - t);
  return 1 - r * r * HALF;
}

/** Ease out (cubic), for camera moves; `t` runs from 0 to 1. */
export function easeOut(t: number): number {
  const r = 1 - t;
  return 1 - r * r * r;
}

/** The value `share` of the way from a to b. */
export function lerp(a: number, b: number, share: number): number {
  return a + (b - a) * share;
}
