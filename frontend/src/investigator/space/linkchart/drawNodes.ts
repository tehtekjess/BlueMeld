// Drawing the chart's nodes: board cards, observable pills and collapsed groups, with a "NEW" tag
// and a pin dot when they apply. Each node records its drawn size on its simulation node.

import { select } from "d3-selection";
import { plural } from "@shared/format";
import type { ChartBoard, ChartObservable, IocState } from "@shared/types";
import type { Joined, Layer, SimNode, Single } from "./chartTypes";
import { UNNAMED_GROUP_COLOR } from "./drawGroups";
import { BOARD, GROUP_NODE, NEW_TAG, OBSERVABLE, PIN, half } from "./geometry";
import { isPinned } from "./layout";
import type { ChartView, VGroup, VNode } from "./model";
import { appendText, clip, textWidth } from "./svgText";

/** What drawing a node needs besides the node itself. */
export interface NodeDrawContext {
  nodes: ReadonlyMap<string, SimNode>;
  colors: ReadonlyMap<string, string>;
  /** "As of" a past date: the pin dot doesn't offer to release the pin. */
  readOnly: boolean;
}

const TYPE_LABEL: Readonly<Record<string, string>> = {
  ip: "IP",
  domain: "DOMAIN",
  url: "URL",
  email: "EMAIL",
  hash: "HASH",
  file: "FILE",
  user: "ACCOUNT",
  process: "PROCESS",
  email_subject: "SUBJECT",
  registry: "REGISTRY",
};

const IOC_TOOLTIP: Readonly<Record<IocState, string>> = {
  yes: "IOC",
  candidate: "IOC candidate: awaiting a decision",
  no: "Not an IOC",
  unassessed: "Not assessed",
};

/** Draws every node of the view afresh. Returns the nodes drawn for the first time, for the caller to make interactive. */
export function renderNodes(layer: Layer, view: ChartView, ctx: NodeDrawContext): Joined<SVGGElement, VNode> {
  const sel = layer.selectAll<SVGGElement, VNode>("g.lc-node").data(view.nodes, (d) => d.id);
  sel.exit().remove();
  const enter = sel.enter().append("g").attr("tabindex", 0).attr("role", "button");
  enter.merge(sel).each(function (d) {
    drawNode(select(this), d, ctx);
  });
  return enter;
}

function drawNode(g: Single<SVGGElement>, d: VNode, ctx: NodeDrawContext): void {
  g.selectAll("*").remove();
  const sn = ctx.nodes.get(d.id);
  if (!sn) return;
  if (d.board) drawBoard(g, d.board, sn);
  else if (d.obs) drawObservable(g, d.obs, sn);
  else if (d.group) drawGroupNode(g, d.group, sn, ctx.colors.get(d.group.id) || UNNAMED_GROUP_COLOR);
  if (d.isNew) drawNewTag(g, sn);
  if (isPinned(sn)) drawPin(g, sn, ctx.readOnly);
}

function drawBoard(g: Single<SVGGElement>, b: ChartBoard, sn: SimNode): void {
  sn.w = BOARD.width;
  sn.h = BOARD.height;
  const left = -half(BOARD.width);
  const top = -half(BOARD.height);
  const textX = left + BOARD.textX;
  g.attr("class", `lc-node board${b.status === "closed" ? " closed" : ""}`).attr(
    "aria-label",
    `Board #${b.number}: ${b.title}`,
  );
  g.append("rect")
    .attr("class", "box")
    .attr("x", left)
    .attr("y", top)
    .attr("width", BOARD.width)
    .attr("height", BOARD.height)
    .attr("rx", BOARD.radius);
  g.append("rect")
    .attr("class", "stripe")
    .attr("x", left)
    .attr("y", top + BOARD.stripe.top)
    .attr("width", BOARD.stripe.width)
    .attr("height", BOARD.height - BOARD.stripe.inset)
    .attr("rx", BOARD.stripe.radius);
  appendText(g, "n", { x: textX, y: top + BOARD.headY }).text(`#${b.number}`);
  appendText(g, "st", { x: left + BOARD.statusX, y: top + BOARD.headY }).text(boardStatus(b));
  if (b.confidence) drawConfidence(g, b.confidence);
  appendText(g, "ti", { x: textX, y: top + BOARD.titleY }).text(clip(b.title, BOARD.titleChars));
  appendText(g, "th", { x: textX, y: top + BOARD.theoryY }).text(
    b.theory ? clip(b.theory, BOARD.theoryChars) : "No theory written yet",
  );
  g.append("title").text(boardTooltip(b));
}

/** "open · Alice": the status and the first name of whoever opened the board. */
function boardStatus(b: ChartBoard): string {
  const by = b.opened_by ? ` · ${b.opened_by.split(" ")[0] ?? ""}` : "";
  return `${b.status}${by}`;
}

function boardTooltip(b: ChartBoard): string {
  const head = `#${b.number} ${b.title}`;
  if (!b.theory) return head;
  const confidence = b.confidence ? ` (${b.confidence})` : "";
  return `${head}\nTheory${confidence}: ${b.theory}`;
}

function drawConfidence(g: Single<SVGGElement>, confidence: NonNullable<ChartBoard["confidence"]>): void {
  const pill = BOARD.confidence;
  const c = g
    .append("g")
    .attr("class", `conf ${confidence}`)
    .attr("transform", `translate(${half(BOARD.width) - pill.fromRight},${-half(BOARD.height) + pill.top})`);
  c.append("rect").attr("width", pill.width).attr("height", pill.height).attr("rx", pill.radius);
  c.append("text")
    .attr("x", pill.textX)
    .attr("y", pill.textY)
    .attr("text-anchor", "middle")
    .text(confidence.toUpperCase());
}

function drawObservable(g: Single<SVGGElement>, o: ChartObservable, sn: SimNode): void {
  g.attr("class", `lc-node observable ioc-${o.ioc}`).attr("aria-label", `${o.type} ${o.value}`);
  const ty = g
    .append("text")
    .attr("class", "ty")
    .attr("y", OBSERVABLE.textY)
    .text(TYPE_LABEL[o.type] || o.type.toUpperCase());
  const v = g.append("text").attr("class", "v").attr("y", OBSERVABLE.textY).text(clip(o.value, OBSERVABLE.valueChars));
  const tw = textWidth(ty.node(), OBSERVABLE.typeWidthFallback);
  const vw = textWidth(v.node(), OBSERVABLE.valueWidthFallback);
  const w = tw + vw + OBSERVABLE.extraWidth;
  sn.w = w;
  sn.h = OBSERVABLE.height;
  const textX = -half(w) + OBSERVABLE.textX;
  ty.attr("x", textX);
  v.attr("x", textX + tw + OBSERVABLE.gap);
  g.insert("rect", "text")
    .attr("class", "box")
    .attr("x", -half(w))
    .attr("y", -half(OBSERVABLE.height))
    .attr("width", w)
    .attr("height", OBSERVABLE.height)
    .attr("rx", OBSERVABLE.radius);
  g.append("title").text(
    `${o.type} ${o.value}\n${IOC_TOOLTIP[o.ioc]} · on ${o.boards} board${o.boards === 1 ? "" : "s"}`,
  );
}

function drawGroupNode(g: Single<SVGGElement>, grp: VGroup, sn: SimNode, color: string): void {
  const { width, height, radius, stackOffset } = GROUP_NODE;
  sn.w = width;
  sn.h = height;
  const left = -half(width);
  const top = -half(height);
  const textX = left + GROUP_NODE.textX;
  g.attr("class", `lc-node group${grp.closed ? " closed" : ""}`).attr("aria-label", `Collapsed group: ${grp.name}`);
  g.append("rect")
    .attr("class", "stack")
    .attr("x", left + stackOffset)
    .attr("y", top + stackOffset)
    .attr("width", width)
    .attr("height", height)
    .attr("rx", radius);
  g.append("rect")
    .attr("class", "box")
    .attr("x", left)
    .attr("y", top)
    .attr("width", width)
    .attr("height", height)
    .attr("rx", radius)
    .style("stroke", color);
  appendText(g, "gn", { x: textX, y: top + GROUP_NODE.nameY }).text(
    clip(grp.campaign ? grp.name : "Unnamed group", GROUP_NODE.nameChars),
  );
  appendText(g, "gm", { x: textX, y: top + GROUP_NODE.metaY }).text(
    `${plural(grp.boards, "board")} · ${plural(grp.observables, "shared observable")}`,
  );
  appendText(g, "gm", { x: textX, y: top + GROUP_NODE.statusY }).text(groupNodeStatus(grp));
  // how many search matches are folded into it (highlight.ts fills it in)
  appendText(g, "found", { x: -left - GROUP_NODE.textX, y: top + GROUP_NODE.statusY }).attr("text-anchor", "end");
  g.append("title").text(
    grp.closed ? "A closed campaign. Reopen it to expand it." : "A collapsed group. Double-click to expand it.",
  );
}

function groupNodeStatus(grp: VGroup): string {
  if (grp.newActivity) return "closed · new boards joined";
  if (grp.closed) return `${grp.campaign?.confidence ?? ""} · closed`;
  return `${grp.campaign ? `${grp.campaign.confidence} · ` : ""}collapsed`;
}

function drawNewTag(g: Single<SVGGElement>, sn: SimNode): void {
  const t = g
    .append("g")
    .attr("class", "lc-newtag")
    .attr("transform", `translate(${-half(sn.w) + NEW_TAG.insetX},${-half(sn.h) - NEW_TAG.raise})`);
  t.append("rect").attr("width", NEW_TAG.width).attr("height", NEW_TAG.height).attr("rx", NEW_TAG.radius);
  t.append("text").attr("x", NEW_TAG.textX).attr("y", NEW_TAG.textY).attr("text-anchor", "middle").text("NEW");
}

function drawPin(g: Single<SVGGElement>, sn: SimNode, readOnly: boolean): void {
  g.append("circle")
    .attr("class", "lc-pin")
    .attr("r", PIN.radius)
    .attr("cx", half(sn.w) - PIN.inset)
    .attr("cy", half(sn.h) - PIN.inset)
    .append("title")
    .text(readOnly ? "Pinned where someone put it." : "Pinned where someone put it. Double-click to release it.");
}
