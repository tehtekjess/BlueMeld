// Highlighting on the chart: the selected item, dimming what is neither next to it nor a search
// match, and how many matches each collapsed group holds.

import type { ChartSelection, Layers } from "./chartTypes";
import type { ChartView, VEdge, VGroup, VNode } from "./model";

/** What to highlight: the selection, the search matches (null when there is no search), and the matches folded into each collapsed group. */
export interface HighlightState {
  selected: ChartSelection | null;
  matches: ReadonlySet<string> | null;
  inside?: ReadonlyMap<string, number>;
}

/** What stays bright around the selection: its neighbours, a group's members, or a suggestion's two ends. */
export function neighbours(view: ChartView, sel: ChartSelection | null): Set<string> | null {
  if (!sel) return null;
  if (sel.kind === "group") return groupNeighbours(view, sel.id);
  if (sel.kind === "suggestion") return suggestionEnds(view, sel.id);
  const keep = new Set<string>([sel.id]);
  for (const e of view.edges) {
    if (e.a === sel.id) keep.add(e.b);
    if (e.b === sel.id) keep.add(e.a);
  }
  return keep;
}

function groupNeighbours(view: ChartView, id: string): Set<string> | null {
  const g = view.groups.find((x) => x.id === id);
  if (!g) return null;
  return g.collapsed ? new Set([g.id]) : new Set(g.members);
}

function suggestionEnds(view: ChartView, id: string): Set<string> | null {
  const e = view.edges.find((x) => x.suggestion?.id === id);
  return e ? new Set([e.a, e.b]) : null;
}

/** Sets the "sel" and "dim" classes on everything drawn. */
export function applyHighlight(layers: Layers, view: ChartView, state: HighlightState): void {
  const keep = neighbours(view, state.selected);
  const { selected, matches } = state;
  const isDimmed = (id: string): boolean => (keep !== null && !keep.has(id)) || (matches !== null && !matches.has(id));
  const isEdgeDimmed = (d: VEdge): boolean =>
    (keep !== null && !(keep.has(d.a) && keep.has(d.b))) ||
    (matches !== null && !(matches.has(d.a) || matches.has(d.b)));
  const nodes = layers.nodes
    .selectAll<SVGGElement, VNode>("g.lc-node")
    .classed("sel", (d) => selected?.id === d.id)
    .classed("dim", (d) => isDimmed(d.id));
  nodes
    .filter((d) => d.kind === "group")
    .select("text.found")
    .text((d) => {
      const n = state.inside?.get(d.id);
      return n ? `${n} found inside` : "";
    });
  layers.edges.selectAll<SVGLineElement, VEdge>("line").classed("dim", isEdgeDimmed);
  layers.elabels.selectAll<SVGTextElement, VEdge>("text").classed("dim", isEdgeDimmed);
  layers.glabels
    .selectAll<SVGGElement, VGroup>("g.lc-glabel")
    .classed("sel", (d) => selected?.kind === "group" && selected.id === d.id);
}
