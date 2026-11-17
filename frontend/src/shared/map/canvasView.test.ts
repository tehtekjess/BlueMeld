import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent } from "@testing-library/react";
import type { Point } from "./canvasModel";
import { FAKE_FRAME_MS } from "./canvasTestKit";
import {
  around,
  centredOn,
  contains,
  grown,
  holds,
  MapView,
  onScreen,
  shownRect,
  toScreen,
  toWorld,
  VIEW,
  VIEW_CLASS,
  type Camera,
  type Rect,
} from "./canvasView";

/** A screen 1000 x 600 pixels, with no room kept for overlays. */
const SCREEN = { width: 1000, height: 600, insetTop: 0, insetRight: 0 };
/** The camera that draws the world at its own size, from its corner. */
const HOME: Camera = { x: 0, y: 0, k: 1 };
const BOX: Rect = { x0: 0, y0: 0, x1: 100, y1: 50 };

describe("the part of the world on screen", () => {
  it("is the screen over the zoom, shifted by the camera", () => {
    expect(shownRect({ x: -200, y: -100, k: 2 }, SCREEN)).toEqual({ x0: 100, y0: 50, x1: 600, y1: 350 });
  });

  it("grows by a share of its size on every side, plus a pad", () => {
    expect(grown(BOX, 0.5, 10)).toEqual({ x0: -60, y0: -35, x1: 160, y1: 85 });
  });

  it.each<[string, Rect, boolean]>([
    ["itself", BOX, true],
    ["a part of it", { x0: 10, y0: 10, x1: 90, y1: 40 }, true],
    ["a box one unit past its right", { ...BOX, x1: 101 }, false],
    ["a box one unit past its top", { ...BOX, y0: -1 }, false],
  ])("contains %s, or not", (_case, inner, inside) => {
    expect(contains(BOX, inner)).toBe(inside);
  });

  it.each<[string, Point, boolean]>([
    ["its corner", [0, 0], true],
    ["its far corner", [100, 50], true],
    ["a point just past its right", [100.01, 25], false],
    ["a point just above it", [50, -0.01], false],
  ])("holds %s, or not", (_case, p, inside) => {
    expect(holds(BOX, p)).toBe(inside);
  });
});

describe("whether a box is on screen", () => {
  const WITH_OVERLAYS = { width: 1000, height: 600, insetTop: 50, insetRight: 200 };

  it.each<[string, Point, boolean]>([
    ["the middle", [400, 300], true],
    ["touching the left edge", [10, 300], true],
    ["just past it", [9.9, 300], false],
    ["touching the right overlay", [790, 300], true],
    ["under the right overlay", [850, 300], false],
    ["touching the top overlay", [400, 60], true],
    ["under the top overlay", [400, 55], false],
    ["touching the bottom", [400, 590], true],
    ["just past it", [400, 590.1], false],
  ])("counts a box 10 pixels around %s", (_case, p, on) => {
    expect(onScreen(WITH_OVERLAYS, around(p, 10))).toBe(on);
  });

  it.each([
    ["700 pixels wide or narrower, keeping no room for the right overlay", 700, true],
    ["wider, keeping it", 701, false],
  ])("counts a box near the right edge of a screen %s", (_case, width, on) => {
    expect(onScreen({ ...WITH_OVERLAYS, width }, around([650, 300], 10))).toBe(on);
  });

  it("puts a point in the middle of the part of the screen the overlays leave, at the same zoom", () => {
    const c = centredOn({ x: 0, y: 0, k: 2 }, { width: 1000, height: 600, insetTop: 100, insetRight: 200 }, [50, 40]);

    expect(c).toEqual({ k: 2, x: 300, y: 270 });
  });

  it("puts a point in the middle of a screen 700 pixels wide, which keeps no room for the right overlay", () => {
    const c = centredOn(HOME, { width: 700, height: 600, insetTop: 0, insetRight: 200 }, [50, 40]);

    expect(c).toEqual({ k: 1, x: 300, y: 260 });
  });

  it("finds a world point on screen under the camera", () => {
    expect(toScreen({ x: -100, y: 20, k: 2 }, [50, 40])).toEqual([0, 100]);
  });

  it("finds the world point under a screen point", () => {
    expect(toWorld({ x: -100, y: 20, k: 2 }, [0, 100])).toEqual([50, 40]);
  });
});

describe("how much of the map is drawn", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
  });

  /** Let `n` frames be drawn. */
  const frames = (n: number) => vi.advanceTimersByTime(n * FAKE_FRAME_MS);

  afterEach(() => {
    vi.useRealTimers();
  });

  /** A view of systems at these world points (`keep`: drawn wherever they are), counting its passes over them. */
  function viewOf(systems: { at: Point; keep?: boolean }[]) {
    const root = document.createElement("div");
    const items = systems.map((s) => ({ g: document.createElement("span"), at: s.at, keep: s.keep ?? false }));
    const moveTo = vi.fn();
    let passes = 0;
    const view = new MapView(root, {
      systems: () => {
        passes += 1;
        return items;
      },
      moveTo,
    });
    return { root, items, view, moveTo, passes: () => passes };
  }

  const culled = (items: { g: Element }[]) => items.map((s) => s.g.classList.contains(VIEW_CLASS.culled));

  /** A view of `systems` on the test screen, its camera at `HOME`. */
  function shown(systems: { at: Point; keep?: boolean }[]) {
    const v = viewOf(systems);
    v.view.resized(SCREEN);
    v.view.moved(HOME);
    return v;
  }

  it("draws the systems within half a screen and a system's reach of it, and no others", () => {
    // Half a screen beyond each edge, plus 80 units: x from -580 to 1580, y from -380 to 980.
    const { items } = shown([{ at: [1580, 300] }, { at: [1581, 300] }, { at: [-580, 980] }, { at: [-581, 300] }]);

    expect(culled(items)).toEqual([false, true, false, true]);
  });

  it("draws a system kept drawn wherever it is", () => {
    const { items } = shown([{ at: [5000, 5000], keep: true }]);

    expect(culled(items)).toEqual([false]);
  });

  it("draws every system until the map has a size", () => {
    const { view, items, passes } = viewOf([{ at: [5000, 5000] }]);

    view.moved(HOME);

    expect([culled(items), passes()]).toEqual([[false], 0]);
  });

  it("decides nothing again for a pan that stays within what is drawn", () => {
    const { view, passes } = shown([{ at: [0, 0] }]);
    const before = passes();

    view.moved({ x: -500, y: -300, k: 1 });

    expect(passes()).toBe(before);
  });

  it("draws more once the screen reaches past what is drawn", () => {
    const { view, items } = shown([{ at: [1700, 300] }]);
    const before = culled(items);

    view.moved({ x: -501, y: 0, k: 1 });

    expect([before, culled(items)]).toEqual([[true], [false]]);
  });

  it.each([
    ["twice as far, deciding nothing again", 2, 0],
    ["further than twice, deciding again", 2.01, 1],
  ])("zoomed in %s", (_case, k, more) => {
    const { view, passes } = shown([{ at: [0, 0] }]);
    const before = passes();

    view.moved({ x: 0, y: 0, k });

    expect(passes() - before).toBe(more);
  });

  it("draws only what is near the screen once the camera settles", () => {
    const { view, items } = shown([{ at: [-550, 300] }]);
    view.moved({ x: -400, y: 0, k: 1 });
    const moving = culled(items);

    frames(VIEW.settleFrames);

    expect([moving, culled(items)]).toEqual([[false], [true]]);
  });

  it.each([
    ["badges too small for labels", 0.5, true],
    ["badges large enough for labels", 1, false],
  ])("marks the map far out for %s, or not", (_case, k, far) => {
    const { view, root } = viewOf([]);

    view.moved({ x: 0, y: 0, k });

    expect(root.classList.contains(VIEW_CLASS.far)).toBe(far);
  });

  it("marks the map moving until enough frames are drawn without the camera moving", () => {
    const { view, root } = shown([]);
    frames(VIEW.settleFrames - 1);
    view.moved({ x: 10, y: 0, k: 1 });
    frames(VIEW.settleFrames - 1);
    const stillMoving = root.classList.contains(VIEW_CLASS.moving);

    frames(1);

    expect([stillMoving, root.classList.contains(VIEW_CLASS.moving)]).toEqual([true, false]);
  });

  it("brings a focused system that is off screen to the middle of it", () => {
    const { view, items, moveTo } = shown([{ at: [2000, 300] }]);

    view.focused(items[0]!.g);

    expect(moveTo).toHaveBeenCalledWith({ k: 1, x: -1500, y: 0 });
  });

  it.each<[string, Point, boolean]>([
    ["all of whose badge is on screen", [982, 300], false],
    ["whose badge is partly off screen", [983, 300], true],
  ])("moves the camera for a focused system %s, or not", (_case, at, moves) => {
    const { view, items, moveTo } = shown([{ at }]);

    view.focused(items[0]!.g);

    expect(moveTo.mock.calls.length > 0).toBe(moves);
  });

  it("brings another part of the map that is focused off screen, such as a tile's label strip, to the middle of it", () => {
    const { view, root, moveTo } = shown([]);
    const strip = root.appendChild(document.createElement("span"));
    vi.spyOn(strip, "getBoundingClientRect").mockReturnValue(new DOMRect(1500, 100, 80, 20));

    view.focused(strip);

    expect(moveTo).toHaveBeenCalledWith({ k: 1, x: -1040, y: 190 });
  });

  it("leaves the camera alone when something not on the map is focused", () => {
    const { view, moveTo } = shown([{ at: [2000, 300] }]);

    view.focused(document.body);

    expect(moveTo).not.toHaveBeenCalled();
  });

  it("leaves the camera alone for a system a press focused (regression: a click near the edge moved the map from under the pointer)", () => {
    const { view, items, moveTo } = shown([{ at: [2000, 300] }]);
    fireEvent.pointerDown(document.body);

    view.focused(items[0]!.g);

    expect(moveTo).not.toHaveBeenCalled();
  });

  it("follows the keyboard's focus again once a key is pressed after a press", () => {
    const { view, items, moveTo } = shown([{ at: [2000, 300] }]);
    fireEvent.pointerDown(document.body);
    fireEvent.keyDown(document.body, { key: "Tab" });

    view.focused(items[0]!.g);

    expect(moveTo).toHaveBeenCalledTimes(1);
  });

  it("stops waiting for the camera to settle once it is destroyed", () => {
    const { view } = shown([]);

    view.destroy();

    expect(vi.getTimerCount()).toBe(0);
  });
});
