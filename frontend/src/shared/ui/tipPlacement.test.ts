import { describe, expect, it } from "vitest";
import { nudgeInto, placeTip, TIP_GAP_PX, TIP_MARGIN_PX } from "./tipPlacement";

const VIEWPORT = { width: 1000, height: 800 };
const TIP = { width: 200, height: 100 };

describe("nudgeInto", () => {
  it.each([
    ["stays where it is inside the viewport, up to its edges", { left: 0, width: VIEWPORT.width }, 0],
    ["moves left when it runs off the right edge", { left: 850, width: 200 }, VIEWPORT.width - TIP_MARGIN_PX - 1050],
    ["moves right when it runs off the left edge", { left: -30, width: 200 }, 30 + TIP_MARGIN_PX],
    ["keeps its start in view when it is wider than the viewport", { left: 100, width: 1200 }, TIP_MARGIN_PX - 100],
  ])("%s", (_what, menu, by) => {
    expect(nudgeInto(menu, VIEWPORT.width)).toBe(by);
  });
});

describe("placeTip: below the trigger", () => {
  it("centres the tooltip under the trigger", () => {
    const anchor = { left: 400, top: 100, width: 100, height: 20 };

    expect(placeTip(anchor, TIP, VIEWPORT, "below")).toEqual({ left: 350, top: 120 + TIP_GAP_PX });
  });

  it("goes above the trigger when there is no room below", () => {
    const anchor = { left: 400, top: 700, width: 100, height: 20 };

    expect(placeTip(anchor, TIP, VIEWPORT, "below").top).toBe(700 - TIP_GAP_PX - TIP.height);
  });

  it("stays below when it fits exactly", () => {
    const top = VIEWPORT.height - TIP_MARGIN_PX - TIP.height - TIP_GAP_PX - 20;
    const anchor = { left: 400, top, width: 100, height: 20 };

    expect(placeTip(anchor, TIP, VIEWPORT, "below").top).toBe(top + 20 + TIP_GAP_PX);
  });

  it("goes above one pixel past the fit", () => {
    const top = VIEWPORT.height - TIP_MARGIN_PX - TIP.height - TIP_GAP_PX - 20 + 1;
    const anchor = { left: 400, top, width: 100, height: 20 };

    expect(placeTip(anchor, TIP, VIEWPORT, "below").top).toBe(top - TIP_GAP_PX - TIP.height);
  });

  it.each([
    ["the left edge", 0, TIP_MARGIN_PX],
    ["the right edge", 980, VIEWPORT.width - TIP_MARGIN_PX - TIP.width],
  ])("keeps inside the viewport at %s", (_edge, left, expected) => {
    const anchor = { left, top: 100, width: 20, height: 20 };

    expect(placeTip(anchor, TIP, VIEWPORT, "below").left).toBe(expected);
  });

  it("keeps its bottom inside the viewport when it fits neither below nor above", () => {
    const anchor = { left: 400, top: 40, width: 100, height: 20 };

    expect(placeTip(anchor, TIP, { width: 1000, height: 120 }, "below").top).toBe(120 - TIP_MARGIN_PX - TIP.height);
  });

  it("starts at the top margin when the tooltip is taller than the viewport", () => {
    const anchor = { left: 400, top: 40, width: 100, height: 20 };

    expect(placeTip(anchor, TIP, { width: 1000, height: 90 }, "below").top).toBe(TIP_MARGIN_PX);
  });

  it("starts at the margin when the tooltip is wider than the viewport", () => {
    const anchor = { left: 100, top: 100, width: 20, height: 20 };

    expect(placeTip(anchor, { width: 400, height: 50 }, { width: 300, height: 800 }, "below").left).toBe(TIP_MARGIN_PX);
  });
});

describe("placeTip: below the trigger, from its left edge (a menu)", () => {
  it("lines its left edge up with the trigger's, under it", () => {
    const anchor = { left: 400, top: 100, width: 100, height: 20 };

    expect(placeTip(anchor, TIP, VIEWPORT, "below-start")).toEqual({ left: 400, top: 120 + TIP_GAP_PX });
  });

  it("goes above the trigger when there is no room below", () => {
    const anchor = { left: 400, top: 700, width: 100, height: 20 };

    expect(placeTip(anchor, TIP, VIEWPORT, "below-start").top).toBe(700 - TIP_GAP_PX - TIP.height);
  });

  it("moves left to stay inside the viewport when the trigger is near its right edge", () => {
    const anchor = { left: 900, top: 100, width: 60, height: 20 };

    expect(placeTip(anchor, TIP, VIEWPORT, "below-start").left).toBe(VIEWPORT.width - TIP_MARGIN_PX - TIP.width);
  });
});

describe("placeTip: beside the trigger", () => {
  it("goes to the right of the trigger, level with its top", () => {
    const anchor = { left: 300, top: 200, width: 150, height: 24 };

    expect(placeTip(anchor, TIP, VIEWPORT, "side")).toEqual({ left: 450 + TIP_GAP_PX, top: 200 });
  });

  it("goes to the left when there is no room on the right", () => {
    const anchor = { left: 700, top: 200, width: 150, height: 24 };

    expect(placeTip(anchor, TIP, VIEWPORT, "side").left).toBe(700 - TIP_GAP_PX - TIP.width);
  });

  it("keeps inside the bottom of the viewport", () => {
    const anchor = { left: 300, top: 780, width: 150, height: 24 };

    expect(placeTip(anchor, TIP, VIEWPORT, "side").top).toBe(VIEWPORT.height - TIP_MARGIN_PX - TIP.height);
  });

  it("stays on the right, clamped, when neither side has room", () => {
    const anchor = { left: 100, top: 200, width: 300, height: 24 };

    expect(placeTip(anchor, TIP, { width: 450, height: 800 }, "side").left).toBe(450 - TIP_MARGIN_PX - TIP.width);
  });
});
