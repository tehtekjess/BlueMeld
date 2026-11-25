import { describe, expect, it } from "vitest";
import { fitTabs } from "./tabFit";

// The investigation's six tabs at their measured widths (Summary, Events 10, TTP reports 6, Observables 19, Systems,
// Evidence 7), with More 64 px wide and 2 px between tabs.
const WIDTHS = [69, 83, 106, 116, 61, 91];
const base = { widths: WIDTHS, more: 64, gap: 2 };

describe("Which tabs stay on the strip", () => {
  it("keeps every tab when they all fit", () => {
    expect(fitTabs({ ...base, room: 536, active: 0 })).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it("keeps as many as fit beside More, in order", () => {
    // 1000 px: 475 px of strip
    expect(fitTabs({ ...base, room: 475, active: 0 })).toEqual([0, 1, 2, 3]);
  });

  it("gives the open tab the last place when it would not be among them", () => {
    expect(fitTabs({ ...base, room: 475, active: 5 })).toEqual([0, 1, 2, 5]);
  });

  it("drops as many as it must to fit a wide open tab", () => {
    expect(fitTabs({ ...base, widths: [60, 60, 60, 200], room: 340, active: 3 })).toEqual([0, 3]);
  });

  it("keeps the open tab even on a strip too narrow for anything else", () => {
    expect(fitTabs({ ...base, room: 100, active: 4 })).toEqual([4]);
  });

  it("keeps what fits when no tab is open", () => {
    expect(fitTabs({ ...base, room: 475, active: -1 })).toEqual([0, 1, 2, 3]);
  });
});
