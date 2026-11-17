import { describe, expect, it } from "vitest";
import { stateCounts } from "./canvasCollapse";
import { SUMMARY, summarySize, summaryTrim, type SummaryEl } from "./canvasSummary";

const quiet = stateCounts([]);
const WIDE = { width: 2000, height: 900 };

describe("a summary's size", () => {
  it("is at least its least width on a wide tile", () => {
    expect(summarySize({ label: "DMZ", counts: quiet }, WIDE)).toEqual({
      width: SUMMARY.minWidth,
      height: SUMMARY.height,
    });
  });

  it("is as wide as a long label needs, up to 40 characters", () => {
    const long = "Finance workstations, second floor · 10.4.2.0/24 and more";

    const { width } = summarySize({ label: long, counts: quiet }, WIDE);

    expect(width).toBeCloseTo(SUMMARY.labelMaxChars * SUMMARY.labelCharWidth + SUMMARY.padX * 2, 6);
  });

  it("is as wide as its states need", () => {
    const counts = stateCounts([
      ...Array<"touched">(300).fill("touched"),
      ...Array<"compromised">(120).fill("compromised"),
    ]);

    expect(summarySize({ label: "DMZ", counts }, WIDE).width).toBeGreaterThan(SUMMARY.minWidth);
  });

  it.each([
    ["a narrow tile", { width: 120, height: 900 }, { width: 120, height: SUMMARY.height }],
    ["a short tile", { width: 2000, height: 50 }, { width: SUMMARY.minWidth, height: 50 }],
  ])("is never larger than its tile: %s", (_case, tile, size) => {
    expect(summarySize({ label: "DMZ", counts: quiet }, tile)).toEqual(size);
  });
});

describe("where a line stops at a summary", () => {
  const box = { width: 200, height: 64, centre: [1000, 500] } as unknown as SummaryEl;

  it.each([
    ["the side", [1400, 500], 100 + SUMMARY.lineGap],
    ["the top", [1000, 100], 32 + SUMMARY.lineGap],
    ["a corner, along the diagonal", [1100, 532], Math.hypot(100, 32) + SUMMARY.lineGap],
  ] as const)("is at its edge, coming from %s", (_case, from, trim) => {
    expect(summaryTrim(box, from)).toBeCloseTo(trim, 6);
  });

  it("is nowhere for a line from its own centre", () => {
    expect(summaryTrim(box, [1000, 500])).toBe(0);
  });
});
