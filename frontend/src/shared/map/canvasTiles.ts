// Subnet tiles: a tile around each subnet's systems in each column they sit in (red, grey or blue space), labelled
// with the subnet's name and CIDR and drawn in the subnet's own colour. On a map people arrange, the tile's label strip
// and border are handles to drag the whole tile by, the strip opens the tile's menu from the keyboard, and a button
// (shown on hover and focus) collapses the tile into one summary node (canvasSummary.ts).

import type { Band, MapNode, Subnet } from "../types";
import { HALF, shortLabel, SUBNET_TILE } from "./canvasModel";
import { el } from "./canvasDraw";
import { summaryId, systemCount } from "./canvasCollapse";
import { subnetBand, subnetLabel, subnetTiles } from "./subnetTiles";

/** A tile as the map's menus and callbacks see it. */
export interface TileRef {
  readonly subnetId: string;
  /** The column the tile sits in. */
  readonly band: Band;
  /** "{name} · {CIDR}", whole. */
  readonly label: string;
  /** How many systems it holds. */
  readonly count: number;
  /** Drawn as one summary node. */
  readonly collapsed: boolean;
}

/** A tile as the map draws it. */
export interface TileModel extends TileRef {
  /** One per subnet and column. */
  readonly key: string;
  /** Its colour class: its subnet's own band, which may not be the column's. */
  readonly colour: string;
  readonly memberIds: readonly string[];
}

/** The tile as callbacks see it, without the drawing's own fields. */
export function tileRef({ subnetId, band, label, count, collapsed }: TileModel): TileRef {
  return { subnetId, band, label, count, collapsed };
}

/** A tile's handles, in world units: the label strip is this tall, the border this wide to grab, and the collapse
 * button this big, this far in from the tile's top right corner. */
export const TILE_HANDLE = Object.freeze({
  stripHeight: 26,
  edgeWidth: 12,
  toggleSize: 18,
  toggleInset: 6,
  toggleCorner: 4,
  /** Half the width of the button's minus sign. */
  glyph: 5,
});

/** The parts of a tile a person works with: its handles (label strip and border), its collapse button, and the
 * summary it collapses into. */
export const TILE_PARTS = ["handle", "toggle", "summary"] as const;
export type TilePart = (typeof TILE_PARTS)[number];

/** A tile's key: its subnet's, in the column it is in (a subnet has a tile in each column its systems sit in). */
function tileKey({ band, subnetId }: Pick<TileRef, "band" | "subnetId">): string {
  return `${band} ${subnetId}`;
}

/** The map's tiles: one per subnet in each column its systems sit in, collapsed when its subnet is. */
export function tileModels(
  nodes: readonly MapNode[],
  { subnets, collapsed }: { subnets: readonly Subnet[]; collapsed: ReadonlySet<string> },
): TileModel[] {
  const byId = new Map(subnets.map((s) => [s.id, s]));
  return subnetTiles(nodes).map(({ band, subnetId, members }) => {
    const s = byId.get(subnetId);
    return {
      key: tileKey({ band, subnetId }),
      subnetId,
      band,
      label: subnetLabel(s),
      count: members.length,
      collapsed: collapsed.has(subnetId),
      colour: `band-${s ? subnetBand(s) : band}`,
      memberIds: members.map((m) => m.id),
    };
  });
}

/** A tile's rectangle, in world units. */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A drawn tile's elements, kept so a drag can move them. */
export interface TileEl {
  rect: SVGRectElement;
  label: SVGTextElement;
  strip: SVGRectElement | null;
  edge: SVGRectElement | null;
  toggle: SVGGElement | null;
}

function drawToggle(g: SVGGElement, t: TileModel): SVGGElement {
  const size = TILE_HANDLE.toggleSize;
  const mid = size * HALF;
  const toggle = el(
    "g",
    { class: "nm-tile-toggle", role: "button", tabindex: 0, "aria-label": `Collapse ${t.label || "the subnet"}` },
    g,
  );
  el("rect", { width: size, height: size, rx: TILE_HANDLE.toggleCorner }, toggle);
  el("path", { d: `M${mid - TILE_HANDLE.glyph},${mid} H${mid + TILE_HANDLE.glyph}` }, toggle);
  el("title", {}, toggle).textContent = "Collapse into one summary";
  return toggle;
}

/** A tile's group: its outline and label, and, where people arrange the map, its handles and collapse button. */
export function drawTile(parent: SVGGElement, t: TileModel, { interactive }: { interactive: boolean }): TileEl {
  const g = el("g", { class: `nm-tile ${t.colour}`, "data-subnet": t.subnetId, "data-band": t.band }, parent);
  const rect = el("rect", { rx: SUBNET_TILE.corner, class: `nm-subnet ${t.colour}` }, g);
  const short = shortLabel(t.label, SUBNET_TILE.labelMaxChars);
  const label = el("text", { class: `nm-subnet-label ${t.colour}` }, g);
  label.textContent = short;
  if (short !== t.label) el("title", {}, label).textContent = t.label;
  if (!interactive) return { rect, label, strip: null, edge: null, toggle: null };
  const edge = el("rect", { rx: SUBNET_TILE.corner, class: "nm-tile-edge", "stroke-width": TILE_HANDLE.edgeWidth }, g);
  const name = `Subnet ${t.label || "without a name"}, ${systemCount(t.count)}`;
  const strip = el(
    "rect",
    { class: "nm-tile-strip", role: "button", tabindex: 0, "aria-haspopup": "menu", "aria-label": name },
    g,
  );
  // The strip lies over the label, so it carries the label's tooltip.
  if (short !== t.label) el("title", {}, strip).textContent = t.label;
  return { rect, label, strip, edge, toggle: drawToggle(g, t) };
}

/** Put a drawn tile's elements on `box`. */
export function placeTile(t: TileEl, box: Box): void {
  for (const r of [t.rect, t.edge]) {
    if (!r) continue;
    r.setAttribute("x", String(box.x));
    r.setAttribute("y", String(box.y));
    r.setAttribute("width", String(box.width));
    r.setAttribute("height", String(box.height));
  }
  t.label.setAttribute("x", String(box.x + SUBNET_TILE.labelDx));
  t.label.setAttribute("y", String(box.y + SUBNET_TILE.labelDy));
  if (t.strip) {
    t.strip.setAttribute("x", String(box.x));
    t.strip.setAttribute("y", String(box.y));
    t.strip.setAttribute("width", String(box.width));
    t.strip.setAttribute("height", String(TILE_HANDLE.stripHeight));
  }
  const corner = box.x + box.width - TILE_HANDLE.toggleSize - TILE_HANDLE.toggleInset;
  t.toggle?.setAttribute("transform", `translate(${corner},${box.y + TILE_HANDLE.toggleInset})`);
}

/** The part of `tile` that takes the focus, as the map draws it now in `root`: its label strip, or its summary once
 * it is collapsed. The map draws every tile afresh on each update, so a part kept from before may have left the page;
 * none on a map nobody arranges. */
export function drawnTilePart(
  root: ParentNode,
  tile: Pick<TileRef, "subnetId" | "band" | "collapsed">,
): SVGElement | null {
  if (tile.collapsed) {
    const id = summaryId(tileKey(tile));
    return (
      Array.from(root.querySelectorAll<SVGGElement>(".nm-summary")).find(
        (g) => g.getAttribute("data-summary") === id,
      ) ?? null
    );
  }
  const g = Array.from(root.querySelectorAll<SVGGElement>(".nm-tile")).find(
    (t) => t.getAttribute("data-subnet") === tile.subnetId && t.getAttribute("data-band") === tile.band,
  );
  return g?.querySelector<SVGRectElement>(".nm-tile-strip") ?? null;
}
