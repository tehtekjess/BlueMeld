import { describe, expect, it } from "vitest";
import { select } from "d3-selection";
import { appendText, clip, textWidth } from "./svgText";

const SVGNS = "http://www.w3.org/2000/svg";

/** A text element that measures `width`, as a browser would. */
function measured(width: number): SVGTextElement {
  const t = document.createElementNS(SVGNS, "text");
  Object.defineProperty(t, "getComputedTextLength", { value: () => width });
  return t;
}

describe("chart text", () => {
  it.each([
    ["shorter than the limit", "Kerberoasting", 27, "Kerberoasting"],
    ["exactly at the limit", "abcde", 5, "abcde"],
    ["one over the limit", "abcdef", 5, "abcd…"],
    ["empty", "", 5, ""],
    [
      "long, cut with an ellipsis",
      "Finance workstation beaconing to cdn-update-service[.]net",
      27,
      "Finance workstation beacon…",
    ],
  ])("clips text %s", (_case, text, max, expected) => {
    expect(clip(text, max)).toBe(expected);
  });

  it.each([
    ["the measured width", measured(84), 84],
    ["the fallback when the browser measures nothing", measured(0), 30],
    ["the fallback when the browser can't measure", measured(Number.NaN), 30],
    ["the fallback without an element", null, 30],
  ])("reads %s", (_case, text, expected) => {
    expect(textWidth(text, 30)).toBe(expected);
  });

  it("appends a text with its class at a position", () => {
    const g = select(document.createElementNS(SVGNS, "g"));

    const t = appendText(g, "ti", { x: -96, y: -14 }).text("#4");

    expect(t.node()?.outerHTML).toBe('<text class="ti" x="-96" y="-14">#4</text>');
    expect(g.node()?.lastChild).toBe(t.node());
  });
});
