// Drawing the shelf: a quiet frame round the rows of boards (and observables) that connect to
// nothing yet, under the groups, labelled with how many sit on it.

import { plural } from "@shared/format";
import type { Layer } from "./chartTypes";
import { SHELF } from "./geometry";
import type { Shelf } from "./layout";

/** "35 boards · 2 observables": what sits on the shelf. */
export function shelfMeta(shelf: Shelf): string {
  const parts = [plural(shelf.boards, "board")];
  if (shelf.observables) parts.push(plural(shelf.observables, "observable"));
  return parts.join(" · ");
}

/** The shelf's name. */
export const SHELF_NAME = "Not connected yet";

/** Draws the shelf's frame and label in `layer` (under the nodes), or removes them when nothing sits on it. */
export function renderShelf(layer: Layer, shelf: Shelf | null): void {
  const sel = layer.selectAll<SVGGElement, Shelf>("g.lc-shelf").data(shelf ? [shelf] : []);
  sel.exit().remove();
  const enter = sel.enter().append("g").attr("class", "lc-shelf").attr("aria-hidden", "true");
  enter.append("rect").attr("class", "frame").attr("rx", SHELF.radius);
  enter.append("text").attr("class", "name").text(SHELF_NAME);
  enter.append("text").attr("class", "meta");
  const all = enter.merge(sel);
  all
    .select("rect")
    .attr("x", (d) => d.x)
    .attr("y", (d) => d.y)
    .attr("width", (d) => d.width)
    .attr("height", (d) => d.height);
  all
    .select("text.name")
    .attr("x", (d) => d.x + SHELF.labelX)
    .attr("y", (d) => d.y + SHELF.nameY);
  all
    .select("text.meta")
    .attr("x", (d) => d.x + SHELF.labelX)
    .attr("y", (d) => d.y + SHELF.metaY)
    .text(shelfMeta);
}
