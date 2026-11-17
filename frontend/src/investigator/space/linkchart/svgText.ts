// Small helpers for the chart's SVG text: shortening, measuring and placing it.

import type { Single } from "./chartTypes";

/** `s`, cut to at most `max` characters with an ellipsis. */
export function clip(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/** The rendered width of a text element, or `fallback` when the browser can't measure it (0 or NaN). */
export function textWidth(text: SVGTextElement | null, fallback: number): number {
  const width = text?.getComputedTextLength() ?? 0;
  return width || fallback;
}

/** Appends a `<text>` with a class at a position, and returns it. */
export function appendText(
  g: Single<SVGGElement>,
  className: string,
  at: { x: number; y: number },
): Single<SVGTextElement> {
  return g.append("text").attr("class", className).attr("x", at.x).attr("y", at.y);
}
