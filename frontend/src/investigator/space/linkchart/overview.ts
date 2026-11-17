// The overview: zoomed out past the point where a node's text can be read, each group (and the
// shelf) is named by a label drawn at screen size over where it is. Where two labels would overlap,
// the larger group's wins, so a fitted chart of hundreds of boards still reads as its campaigns.
// The labels live outside the zoomed viewport and are placed again on every tick and every zoom.

import { select } from "d3-selection";
import type { ZoomTransform } from "d3-zoom";
import type { ChartSelection, Layer, SimNode, SvgRoot } from "./chartTypes";
import { groupMeta } from "./drawGroups";
import { SHELF_NAME, shelfMeta } from "./drawShelf";
import { OVERVIEW_LABEL, ZOOM, coord, half } from "./geometry";
import type { Shelf } from "./layout";
import type { ChartView, VGroup } from "./model";
import { clip, textWidth } from "./svgText";

/** The shelf's label id: no group has it. */
export const SHELF_LABEL_ID = "shelf";

/** One label: a group's, or the shelf's. `weight` orders them when they overlap (more boards first). */
interface Entry {
  id: string;
  name: string;
  meta: string;
  weight: number;
  color: string;
  /** The nodes it is placed over: the collapsed group, or an expanded group's members. */
  over: readonly string[];
  group: VGroup | null;
  /** An unnamed pair of boards: drawn quieter, so the campaigns stand out. */
  minor: boolean;
}

/** The most boards an unnamed group has and still counts as a pair (as the side panel's list does). */
const PAIR_BOARDS = 2;

/** A label's box on the screen. */
interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

function overlaps(a: Box, b: Box): boolean {
  const g = OVERVIEW_LABEL.gap;
  return a.x < b.x + b.w + g && b.x < a.x + a.w + g && a.y < b.y + b.h + g && b.y < a.y + a.h + g;
}

function groupEntry(g: VGroup, color: string): Entry {
  return {
    id: g.id,
    name: clip(g.campaign ? g.name : "Unnamed group", OVERVIEW_LABEL.nameChars),
    meta: groupMeta(g),
    weight: g.boards,
    color,
    over: g.collapsed ? [g.id] : g.members,
    group: g,
    minor: !g.campaign && g.boards <= PAIR_BOARDS,
  };
}

function shelfEntry(shelf: Shelf): Entry {
  return {
    id: SHELF_LABEL_ID,
    name: SHELF_NAME,
    meta: shelfMeta(shelf),
    weight: 0,
    color: "",
    over: [],
    group: null,
    minor: false,
  };
}

/** The middle of the nodes a label is placed over, or of the shelf; null when none of them is drawn. */
function anchor(e: Entry, nodes: ReadonlyMap<string, SimNode>, shelf: Shelf | null): [number, number] | null {
  if (e.id === SHELF_LABEL_ID) return shelf ? [shelf.x + half(shelf.width), shelf.y + half(shelf.height)] : null;
  const at = e.over.map((id) => nodes.get(id)).filter((n) => n !== undefined);
  if (!at.length) return null;
  const x = at.reduce((sum, n) => sum + coord(n.x), 0);
  const y = at.reduce((sum, n) => sum + coord(n.y), 0);
  return [x / at.length, y / at.length];
}

/** The overview's labels, drawn into the chart's root (not the viewport, so they keep their size). */
export class OverviewLabels {
  private readonly layer: Layer;
  private entries: Entry[] = [];
  private readonly widths = new Map<string, number>();

  constructor(
    root: SvgRoot,
    private readonly onSelect: (sel: ChartSelection, focus: boolean) => void,
  ) {
    this.layer = root.append("g").attr("class", "lc-overview");
  }

  /** Draws a label per group of `view`, and one for the shelf. */
  render(view: ChartView, colors: ReadonlyMap<string, string>, shelf: Shelf | null): void {
    this.entries = [
      ...view.groups.map((g) => groupEntry(g, colors.get(g.id) ?? "")),
      ...(shelf ? [shelfEntry(shelf)] : []),
    ].sort((a, b) => b.weight - a.weight);
    const sel = this.layer.selectAll<SVGGElement, Entry>("g.lc-olabel").data(this.entries, (d) => d.id);
    sel.exit().remove();
    const enter = sel.enter().append("g");
    enter.append("rect").attr("class", "chip").attr("rx", OVERVIEW_LABEL.radius).attr("height", OVERVIEW_LABEL.height);
    enter.append("text").attr("class", "name").attr("x", OVERVIEW_LABEL.textX).attr("y", OVERVIEW_LABEL.nameY);
    enter.append("text").attr("class", "meta").attr("x", OVERVIEW_LABEL.textX).attr("y", OVERVIEW_LABEL.metaY);
    enter
      .on("click", (ev: MouseEvent, d) => {
        ev.stopPropagation();
        if (d.group) this.onSelect({ kind: "group", id: d.id }, false);
      })
      .on("keydown", (ev: KeyboardEvent, d) => {
        if (d.group && (ev.key === "Enter" || ev.key === " ")) {
          ev.preventDefault();
          this.onSelect({ kind: "group", id: d.id }, true);
        }
      });
    const widths = this.widths;
    enter.merge(sel).each(function (d) {
      const g = select(this);
      g.attr("class", `lc-olabel${d.group ? "" : " shelf"}${d.minor ? " minor" : ""}`);
      // a group's label selects it; the shelf's only names it
      if (d.group) g.attr("tabindex", 0).attr("role", "button").attr("aria-label", `Group: ${d.name}, ${d.meta}`);
      else g.attr("aria-hidden", "true");
      // the shelf's label keeps the stylesheet's border
      if (d.color) g.select("rect").style("stroke", d.color);
      g.select("text.name").text(d.name);
      g.select("text.meta").text(d.meta);
      const measure = (cls: string): number =>
        textWidth(g.select<SVGTextElement>(`text.${cls}`).node(), OVERVIEW_LABEL.textWidthFallback);
      const width = Math.max(measure("name"), measure("meta")) + OVERVIEW_LABEL.padding;
      g.select("rect").attr("width", width);
      widths.set(d.id, width);
    });
  }

  /**
   * Shows the labels while zoomed out past `ZOOM.overviewBelow`: each over its group, the larger
   * group's where two would overlap. Hides them all otherwise.
   */
  place(t: ZoomTransform, nodes: ReadonlyMap<string, SimNode>, shelf: Shelf | null): void {
    const on = t.k < ZOOM.overviewBelow;
    this.layer.classed("on", on);
    if (!on) return;
    const placed: Box[] = [];
    const shown = new Map<string, Box>();
    for (const e of this.entries) {
      const at = anchor(e, nodes, shelf);
      if (!at) continue;
      const [sx, sy] = t.apply(at);
      const w = this.widths.get(e.id) ?? OVERVIEW_LABEL.textWidthFallback;
      const box = { x: sx - half(w), y: sy - half(OVERVIEW_LABEL.height), w, h: OVERVIEW_LABEL.height };
      if (placed.some((p) => overlaps(p, box))) continue;
      placed.push(box);
      shown.set(e.id, box);
    }
    this.layer
      .selectAll<SVGGElement, Entry>("g.lc-olabel")
      .classed("hidden", (d) => !shown.has(d.id))
      .attr("transform", (d) => {
        const b = shown.get(d.id);
        return b ? `translate(${b.x.toFixed(1)},${b.y.toFixed(1)})` : null;
      });
  }

  /** Marks the selected group's label, and dims the labels of groups the search found nothing in. */
  highlight(selected: ChartSelection | null, bright: ReadonlySet<string> | null): void {
    this.layer
      .selectAll<SVGGElement, Entry>("g.lc-olabel")
      .classed("sel", (d) => selected?.kind === "group" && selected.id === d.id)
      .classed("dim", (d) => bright !== null && !!d.group && !d.over.some((id) => bright.has(id)));
  }
}
