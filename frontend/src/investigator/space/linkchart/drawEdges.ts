// Drawing the chart's lines and their labels: how a board saw an observable, relations between
// observables, links people made, and suggested links. Their ends are set on each tick.

import { select } from "d3-selection";
import type { Joined, Layer } from "./chartTypes";
import type { ChartView, VEdge } from "./model";

function edgeClass(d: VEdge): string {
  return `lc-edge ${d.kind}${d.isNew ? " new" : ""}`;
}

/** A line's tooltip: a person's note, a suggestion's reason, or its label. */
function edgeTooltip(d: VEdge): string {
  if (d.note) return `${d.label}: ${d.note}`;
  if (d.suggestion) return d.suggestion.reason;
  return d.label;
}

/** Draws the view's lines. Returns all of them, for the caller to make suggestions clickable. */
export function renderEdges(layer: Layer, view: ChartView): Joined<SVGLineElement, VEdge> {
  const es = layer.selectAll<SVGLineElement, VEdge>("line").data(view.edges, (d) => d.id);
  es.exit().remove();
  return es
    .enter()
    .append("line")
    .merge(es)
    .attr("class", edgeClass)
    .each(function (d) {
      select(this).selectAll("title").remove();
      select(this).append("title").text(edgeTooltip(d));
    });
}

/** Draws the labels in the middle of the view's lines. */
export function renderEdgeLabels(layer: Layer, view: ChartView): void {
  const ls = layer.selectAll<SVGTextElement, VEdge>("text").data(view.edges, (d) => d.id);
  ls.exit().remove();
  ls.enter()
    .append("text")
    .attr("text-anchor", "middle")
    .merge(ls)
    .attr("class", (d) => `lc-elabel ${d.kind}`)
    .text((d) => d.label);
}
