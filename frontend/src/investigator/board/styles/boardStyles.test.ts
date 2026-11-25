import { describe, expect, it } from "vitest";
import boardSide from "./board-side.css?raw";

describe("board stylesheets", () => {
  it("never lets the side tabs scroll, as the tabs that don't fit go under More (regression: a 1px overflow drew a vertical scroll bar)", () => {
    const rule = /^\.side-tabs\s*\{([^}]*)\}/m.exec(boardSide)?.[1] ?? "";

    expect(rule).toMatch(/\boverflow:\s*visible;/);
  });

  it("draws a side tab's focus ring inside it, where the tab bar can't clip it (regression: its top and bottom were cut off)", () => {
    const rule = /^\.side-tabs \.tab:focus-visible\s*\{([^}]*)\}/m.exec(boardSide)?.[1] ?? "";

    expect(rule).toMatch(/\boutline-offset:\s*-2px;/);
  });
});
