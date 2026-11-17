// Drawing question badges: the number of open questions on a board, an observable, a collapsed
// group, or beside an expanded campaign's label; a tick when every question is answered.

import { select } from "d3-selection";
import type { QuestionAnchorKind } from "@shared/types";
import type { Badge, Joined, Layer } from "./chartTypes";
import { BADGE } from "./geometry";
import type { ChartView, NodeKind, VGroup } from "./model";

/** A badge beside a group's label has `node` = this prefix and the group's id. */
export const LABEL_BADGE_PREFIX = "label:";

const ANCHOR_KIND: Readonly<Record<NodeKind, QuestionAnchorKind>> = {
  board: "investigation",
  observable: "observable",
  group: "campaign",
};

/** The badges to draw: one per node with questions, and one per expanded campaign with questions. */
export function collectBadges(view: ChartView, expanded: readonly VGroup[]): Badge[] {
  const badges: Badge[] = [];
  for (const n of view.nodes) {
    if (!n.questions.total) continue;
    const id = n.kind === "group" ? n.group?.campaign?.id : n.id;
    if (id)
      badges.push({
        key: `${ANCHOR_KIND[n.kind]}:${id}`,
        node: n.id,
        open: n.questions.open,
        total: n.questions.total,
      });
  }
  for (const g of expanded)
    if (g.campaign && g.questions.total)
      badges.push({ key: `campaign:${g.campaign.id}`, node: `${LABEL_BADGE_PREFIX}${g.id}`, ...g.questions });
  return badges;
}

function badgeTitle(d: Badge): string {
  if (!d.open) return "Questions answered";
  return `${d.open} open question${d.open > 1 ? "s" : ""}`;
}

/** Draws the badges. Returns the badges drawn for the first time, for the caller to make clickable. */
export function renderBadges(layer: Layer, badges: readonly Badge[]): Joined<SVGGElement, Badge> {
  const bs = layer.selectAll<SVGGElement, Badge>("g.lc-qb").data(badges, (d) => d.key);
  bs.exit().remove();
  const enter = bs.enter().append("g").attr("tabindex", 0).attr("role", "button");
  enter.append("circle").attr("r", BADGE.radius);
  enter.append("text").attr("text-anchor", "middle").attr("y", BADGE.textY);
  enter.append("title");
  enter
    .merge(bs)
    .attr("class", (d) => `lc-qb${d.open ? "" : " done"}`)
    .each(function (d) {
      select(this)
        .select("text")
        .text(d.open ? String(d.open) : "✓");
      select(this).select("title").text(badgeTitle(d));
    });
  return enter;
}
