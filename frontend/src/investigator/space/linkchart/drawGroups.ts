// Drawing expanded groups: the dashed outline round their members, and the label above it.
// A group's colour comes from its campaign's suspected actor, else a campaign token by position.

import { select } from "d3-selection";
import { actorColor, plural } from "@shared/format";
import type { Joined, LabelBox, Layer, Single } from "./chartTypes";
import { GROUP_LABEL } from "./geometry";
import type { VGroup } from "./model";
import { clip, textWidth } from "./svgText";

/** The campaign palette: design tokens in base.css, light and dark. */
const CAMPAIGN_COLORS = [
  "var(--lc-campaign-1)",
  "var(--lc-campaign-2)",
  "var(--lc-campaign-3)",
  "var(--lc-campaign-4)",
  "var(--lc-campaign-5)",
  "var(--lc-campaign-6)",
] as const;

/** The colour of a group nobody has named yet. */
export const UNNAMED_GROUP_COLOR = "var(--lc-group-unnamed)";

/** A group's colour as a CSS value; `index` is its position in the view, for the campaign palette. */
export function groupColor(g: VGroup, index: number): string {
  if (g.campaign?.threat_actor) return actorColor(g.campaign.threat_actor.id, g.campaign.threat_actor.is_default);
  if (!g.campaign) return UNNAMED_GROUP_COLOR;
  return CAMPAIGN_COLORS[index % CAMPAIGN_COLORS.length] ?? CAMPAIGN_COLORS[0];
}

/** The second line of a group's label: "likely · APT-X? · 3 boards · closed". */
export function groupMeta(g: VGroup): string {
  const parts: string[] = [];
  if (g.campaign) parts.push(g.campaign.confidence);
  if (g.campaign?.threat_actor) parts.push(`${g.campaign.threat_actor.name}?`);
  parts.push(plural(g.boards, "board"));
  if (g.closed) parts.push("closed");
  return parts.join(" · ");
}

function hullClass(g: VGroup): string {
  return `lc-hull${g.campaign ? "" : " unnamed"}${g.closed ? " closed" : ""}`;
}

/** Draws the outlines of the expanded groups (their paths are set on each tick). */
export function renderHulls(layer: Layer, expanded: readonly VGroup[], colors: ReadonlyMap<string, string>): void {
  const hs = layer.selectAll<SVGPathElement, VGroup>("path").data(expanded, (d) => d.id);
  hs.exit().remove();
  hs.enter()
    .append("path")
    .merge(hs)
    .attr("class", hullClass)
    .style("--lc-group-color", (d) => colors.get(d.id) ?? UNNAMED_GROUP_COLOR);
}

/**
 * Draws the labels of the expanded groups and records each label's width in `boxes`. Returns the
 * labels drawn for the first time, for the caller to make clickable.
 */
export function renderGroupLabels(
  layer: Layer,
  expanded: readonly VGroup[],
  colors: ReadonlyMap<string, string>,
  boxes: Map<string, LabelBox>,
): Joined<SVGGElement, VGroup> {
  const gl = layer.selectAll<SVGGElement, VGroup>("g.lc-glabel").data(expanded, (d) => d.id);
  gl.exit().remove();
  const enter = gl.enter().append("g").attr("class", "lc-glabel").attr("tabindex", 0).attr("role", "button");
  enter.append("rect").attr("rx", GROUP_LABEL.radius).attr("height", GROUP_LABEL.height);
  enter.append("text").attr("class", "name").attr("x", GROUP_LABEL.textX).attr("y", GROUP_LABEL.nameY);
  enter.append("text").attr("class", "meta").attr("x", GROUP_LABEL.textX).attr("y", GROUP_LABEL.metaY);
  enter.merge(gl).each(function (d) {
    boxes.set(d.id, { width: fillGroupLabel(select(this), d, colors.get(d.id) ?? UNNAMED_GROUP_COLOR) });
  });
  return enter;
}

/** Writes a label's text and sizes its box to fit; returns the box's width. */
function fillGroupLabel(g: Single<SVGGElement>, d: VGroup, color: string): number {
  const rect = g.select("rect").style("stroke", color);
  g.select("text.name").text(d.campaign ? clip(d.name, GROUP_LABEL.nameChars) : "Unnamed group: name it");
  g.select("text.meta").text(groupMeta(d));
  const measure = (cls: string): number =>
    textWidth(g.select<SVGTextElement>(`text.${cls}`).node(), GROUP_LABEL.textWidthFallback);
  const width = Math.max(measure("name"), measure("meta")) + GROUP_LABEL.padding;
  rect.attr("width", width);
  return width;
}
