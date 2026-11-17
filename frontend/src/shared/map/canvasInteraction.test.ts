// Dragging on the network map (canvasInteraction.ts): when a press counts as a click and when as a drag. The
// camera is not zoomed here, so a pixel on screen is a unit of the world. And what counts as the background when
// clicks on it zoom.
import { afterEach, describe, expect, it, vi } from "vitest";
import { el } from "./canvasDraw";
import { DRAG } from "./canvasModel";
import { attachDrag, bindBackground } from "./canvasInteraction";
import { clickRapidly, dragFrom } from "./canvasTestKit";

/** A circle on a layer of a map, draggable, and the hooks its drag calls. */
function draggable() {
  const layer = el("g", {}, el("svg", {}, document.body));
  const target = el("circle", {}, layer);
  const hooks = { onStart: vi.fn(), onMove: vi.fn(), onEnd: vi.fn() };
  attachDrag(target, layer, hooks);
  return { target, hooks };
}

afterEach(async () => {
  document.body.replaceChildren();
  // d3-drag swallows the click that ends a drag until a timeout it sets on the window: let it run.
  await new Promise((done) => setTimeout(done, 0));
});

describe("a press on something draggable", () => {
  it.each([
    ["no further than the click distance, as a click", DRAG.clickDistancePx, false],
    ["a pixel past it, as a drag", DRAG.clickDistancePx + 1, true],
  ])("counts a press that moves %s", (_case, px, moved) => {
    const { target, hooks } = draggable();

    dragFrom(target, [0, 0], [px, 0]);

    expect(hooks.onEnd).toHaveBeenCalledWith(moved);
  });

  it("moves nothing while the press is within the click distance", () => {
    const { target, hooks } = draggable();

    dragFrom(target, [0, 0], [DRAG.clickDistancePx, 0]);

    expect(hooks.onMove).not.toHaveBeenCalled();
  });
});

describe("double-clicking the network map", () => {
  /** A map with one part of the given class on it; clicks on the background zoom (`zoomAt`). */
  function mapWith(cls: string) {
    const svg = el("svg", {}, document.body);
    const part = el("rect", { class: cls }, el("g", {}, svg));
    const zoomAt = vi.fn();
    bindBackground(svg, () => ({ interactive: true }), zoomAt);
    return { part, zoomAt };
  }

  it.each([
    ["a column's background", "nm-band-bg"],
    ["a subnet tile's inside", "nm-subnet"],
  ])("zooms on %s: it is background", (_case, cls) => {
    const { part, zoomAt } = mapWith(cls);

    clickRapidly(part, [100, 100], 2);

    expect(zoomAt).toHaveBeenCalledOnce();
  });

  it.each([
    ["a system", "nm-node"],
    ["a collapsed subnet", "nm-summary"],
    ["a line", "nm-line"],
    ["a line drawn as a ring (regression: it zoomed as well as opening the line)", "nm-line-ring"],
    ["a tile's label strip", "nm-tile-strip"],
    ["a tile's border", "nm-tile-edge"],
    ["a tile's collapse button", "nm-tile-toggle"],
  ])("leaves the zoom alone on %s", (_case, cls) => {
    const { part, zoomAt } = mapWith(cls);

    clickRapidly(part, [100, 100], 2);

    expect(zoomAt).not.toHaveBeenCalled();
  });
});
