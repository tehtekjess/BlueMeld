// A collapsed subnet tile's summary node: one box for the whole tile with its label, how many systems it holds and
// how many of them are compromised, touched or contained, coloured by the worst of them; and, while a search matches
// systems inside it, how many. It sits in the middle of the tile it stands for and is never larger than that tile, so
// two summaries overlap only where their tiles do: the layout lays none out overlapping, though a person may drag one
// tile onto another. Lines to its systems end at its edge.

import { HALF, shortLabel, type Point } from "./canvasModel";
import { el } from "./canvasDraw";
import { matchCount, stateSummary, systemCount, worstState, type StateCounts } from "./canvasCollapse";

/** The summary's box and text, in world units. */
export const SUMMARY = Object.freeze({
  height: 64,
  corner: 14,
  /** As wide as its text needs, at least this, and never wider than its tile. */
  minWidth: 176,
  padX: 12,
  /** The label is 12px bold and the states 10.5px: about this wide a character. */
  labelCharWidth: 7.4,
  statesCharWidth: 6.4,
  labelMaxChars: 40,
  /** A label is never cut shorter than this, however narrow the tile. */
  minChars: 6,
  labelDy: -10,
  countDy: 7,
  statesDy: 22,
  /** Lines stop this far outside the box. */
  lineGap: 4,
  /** The match count, a pill on the box's top right corner. */
  matchHeight: 16,
  matchCharWidth: 6,
  matchPadX: 7,
  matchInset: 12,
});

/** A drawn summary's elements, kept so it can be moved and marked. */
export interface SummaryEl {
  readonly id: string;
  readonly g: SVGGElement;
  readonly width: number;
  readonly height: number;
  readonly match: SVGGElement;
  /** What a screen reader hears, before and after the count of search matches. */
  readonly spoken: Readonly<{ before: string; after: string }>;
  /** Where its centre is now, in world units. */
  centre: Point;
}

/** What a summary says about its tile. */
export interface SummaryContent {
  /** The summary's id (`summaryId`), which lines name it by. */
  id: string;
  /** The tile's label, whole. */
  label: string;
  count: number;
  counts: StateCounts;
  /** The subnet's colour class. */
  colour: string;
  /** Focusable, as a button that expands the subnet. */
  interactive: boolean;
}

const UNNAMED = "Subnet without a name";

function spokenStates(counts: StateCounts): string {
  const states = stateSummary(counts).replaceAll(" · ", ", ");
  return states ? `, ${states}` : "";
}

/** The summary's size: wide enough for its words (but at least `minWidth`), and no larger than its tile. */
export function summarySize(
  c: Pick<SummaryContent, "label" | "counts">,
  tile: { width: number; height: number },
): { width: number; height: number } {
  const label = Math.min(c.label.length || UNNAMED.length, SUMMARY.labelMaxChars) * SUMMARY.labelCharWidth;
  const states = stateSummary(c.counts).length * SUMMARY.statesCharWidth;
  const wanted = Math.max(SUMMARY.minWidth, Math.max(label, states) + SUMMARY.padX + SUMMARY.padX);
  return { width: Math.min(wanted, tile.width), height: Math.min(SUMMARY.height, tile.height) };
}

/** `text` cut to what `width` holds at `charWidth` a character. */
function fit(text: string, width: number, charWidth: number): string {
  const room = Math.floor((width - SUMMARY.padX - SUMMARY.padX) / charWidth);
  return shortLabel(text, Math.max(SUMMARY.minChars, Math.min(SUMMARY.labelMaxChars, room)));
}

function drawMatchPill(g: SVGGElement, { width, height }: { width: number; height: number }): SVGGElement {
  const match = el("g", { class: "nm-summary-match" }, g);
  const pill = { y: -SUMMARY.matchHeight * HALF, height: SUMMARY.matchHeight, rx: SUMMARY.matchHeight * HALF };
  el("rect", { ...pill, class: "nm-summary-pill" }, match);
  el("text", { "text-anchor": "middle", dy: "0.35em", class: "nm-summary-pill-text" }, match);
  match.setAttribute("transform", `translate(${width * HALF - SUMMARY.matchInset},${-height * HALF})`);
  return match;
}

function drawText(
  g: SVGGElement,
  { y, cls, text, whole }: { y: number; cls: string; text: string; whole: string },
): void {
  const t = el("text", { y, "text-anchor": "middle", class: cls }, g);
  t.textContent = text;
  if (text !== whole) el("title", {}, t).textContent = whole;
}

/** Draw a summary in `parent`, sized for `tile` (its rectangle as the expanded tile would draw it); `placeSummary`
 * puts its centre. */
export function drawSummary(
  parent: SVGGElement,
  c: SummaryContent,
  tile: { width: number; height: number },
): SummaryEl {
  const size = summarySize(c, tile);
  const g = el("g", { class: `nm-summary ${c.colour} state-${worstState(c.counts)}`, "data-summary": c.id }, parent);
  if (c.interactive) {
    g.setAttribute("tabindex", "0");
    g.setAttribute("role", "button");
  }
  const spoken = {
    before: `${c.label || UNNAMED}: ${systemCount(c.count)}${spokenStates(c.counts)}`,
    after: `. Collapsed subnet${c.interactive ? "; press Enter to expand it" : ""}`,
  };
  g.setAttribute("aria-label", spoken.before + spoken.after);
  const box = { x: -size.width * HALF, y: -size.height * HALF, ...size, rx: SUMMARY.corner };
  el("rect", { ...box, class: "nm-summary-box" }, g);
  const label = c.label || UNNAMED;
  drawText(g, {
    y: SUMMARY.labelDy,
    cls: "nm-summary-label",
    text: fit(label, size.width, SUMMARY.labelCharWidth),
    whole: label,
  });
  drawText(g, { y: SUMMARY.countDy, cls: "nm-summary-count", text: systemCount(c.count), whole: systemCount(c.count) });
  const states = stateSummary(c.counts);
  if (states) {
    const text = fit(states, size.width, SUMMARY.statesCharWidth);
    drawText(g, { y: SUMMARY.statesDy, cls: "nm-summary-states", text, whole: states });
  }
  return { id: c.id, g, ...size, match: drawMatchPill(g, size), spoken, centre: [0, 0] };
}

/** Move a summary's centre to `centre` (world units). */
export function placeSummary(s: SummaryEl, centre: Point): void {
  s.centre = centre;
  s.g.setAttribute("transform", `translate(${centre[0]},${centre[1]})`);
}

/** How far from its centre a line coming from `from` stops: at the box's edge, and a little outside it. */
export function summaryTrim(s: SummaryEl, from: Point): number {
  const dx = Math.abs(from[0] - s.centre[0]);
  const dy = Math.abs(from[1] - s.centre[1]);
  const length = Math.hypot(dx, dy);
  if (!length) return 0;
  const toSide = dx ? (s.width * HALF) / dx : Number.POSITIVE_INFINITY;
  const toTop = dy ? (s.height * HALF) / dy : Number.POSITIVE_INFINITY;
  return Math.min(toSide, toTop) * length + SUMMARY.lineGap;
}

/** Show, and say, how many systems inside a summary a search matched (none: the summary is not marked). */
export function markSummary(s: SummaryEl, matches: number): void {
  s.g.classList.toggle("hl", matches > 0);
  const text = matches > 0 ? matchCount(matches) : "";
  s.g.setAttribute("aria-label", `${s.spoken.before}${text ? `, ${text}` : ""}${s.spoken.after}`);
  const pill = s.match.querySelector("rect");
  const label = s.match.querySelector("text");
  if (!pill || !label) return;
  label.textContent = text;
  const width = text.length * SUMMARY.matchCharWidth + SUMMARY.matchPadX + SUMMARY.matchPadX;
  pill.setAttribute("x", String(-width * HALF));
  pill.setAttribute("width", String(text ? width : 0));
}
