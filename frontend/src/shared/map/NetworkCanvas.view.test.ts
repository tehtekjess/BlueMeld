// What the map draws for what the camera shows (canvasView.ts), on the real canvas: systems well off screen are not
// drawn but keep their groups, a system the keyboard focuses is brought into view, the map is marked moving while the
// camera moves, and a halo with nothing to show is not drawn. What the stylesheets make of these marks is checked in
// the browsers (e2e/map-scale.spec.ts).
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { fireEvent } from "@testing-library/react";
import type { MapData, MapNode } from "../types";
import {
  badge,
  CAMERA_DONE_MS,
  cameraOf,
  centreOf,
  fakeAnimationClock,
  FAKE_FRAME_MS,
  GROWN_WORLD,
  mountCanvas,
  mouse,
  recordedMap,
  recordedNode,
  stubPathGeometry,
} from "./canvasTestKit";
import { VIEW, VIEW_CLASS } from "./canvasView";
import type { CanvasOptions } from "./NetworkCanvas";

const dc = recordedNode("DC-01");
const fs = recordedNode("FS-01");
const red = recordedNode("203.0.113.44");
/** The recorded map in a world grown for a large network: zoomed in on one system, most are well off screen. */
const grown: MapData = { ...recordedMap, world: GROWN_WORLD };

/** The grown map, drawn on a map whose systems can be clicked (and so focused from the keyboard). */
function drawn(opts: CanvasOptions = { onNodeClick: vi.fn() }, data: MapData = grown) {
  const m = mountCanvas(opts);
  m.canvas.setData(data);
  return m;
}

const culled = (label: string): boolean => badge(label).classList.contains(VIEW_CLASS.culled);
const culledOf = (nodes: readonly MapNode[]): string[] => nodes.filter((n) => culled(n.label)).map((n) => n.label);

beforeAll(stubPathGeometry);

afterEach(() => {
  // End a drag a test left pressed: d3-drag listens on the window until the button comes up.
  fireEvent(window, mouse("mouseup", [0, 0]));
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe("drawing only the systems near the screen", () => {
  it("draws every system while the whole map is on screen", () => {
    drawn();

    expect(culledOf(recordedMap.nodes)).toEqual([]);
  });

  it("draws the systems near the one zoomed in on, and not those well off screen", () => {
    const { canvas } = drawn();

    canvas.fit([dc.id], false);

    expect([culled(dc.label), culled(fs.label), culled(red.label)]).toEqual([false, true, true]);
  });

  it("keeps every system's group, focusable and named, for Tab and screen readers", () => {
    const { canvas, host } = drawn();

    canvas.fit([dc.id], false);

    const groups = [...host.querySelectorAll(".nm-node")];
    expect(groups).toHaveLength(recordedMap.nodes.length);
    expect(groups.filter((g) => g.getAttribute("tabindex") !== "0" || !g.getAttribute("aria-label"))).toEqual([]);
  });

  it("draws every system again once zoomed back out", () => {
    const { canvas } = drawn();
    canvas.fit([dc.id], false);

    canvas.fit(null, false);

    expect(culledOf(recordedMap.nodes)).toEqual([]);
  });

  it("keeps a selected system drawn wherever the camera is, since dragging the selection moves it", () => {
    const { canvas } = drawn();
    canvas.setSelected([red.id]);

    canvas.fit([dc.id], false);

    expect(culled(red.label)).toBe(false);
  });

  it("stops drawing a system off screen once it is no longer selected", () => {
    const { canvas } = drawn();
    canvas.setSelected([red.id]);
    canvas.fit([dc.id], false);

    canvas.setSelected([]);

    expect(culled(red.label)).toBe(true);
  });

  it("draws a system new data brings near the screen, and not one it brings well off it", () => {
    const { canvas } = drawn();
    canvas.fit([dc.id], false);
    const near: MapNode = { ...dc, id: "sys_near", label: "NEAR-01" };
    const far: MapNode = { ...red, id: "sys_far", label: "FAR-01" };

    canvas.setData({ ...grown, nodes: [...grown.nodes, near, far] });

    expect([culled("NEAR-01"), culled("FAR-01")]).toEqual([false, true]);
  });

  it("draws a tile's systems off screen while the tile is dragged (regression: they were drawn only once it was dropped)", () => {
    const { canvas, host } = drawn({ draggable: true });
    canvas.fit([dc.id], false);

    fireEvent(
      host.querySelector(`.nm-tile[data-subnet="${dc.subnet_id}"] .nm-tile-strip`)!,
      mouse("mousedown", [0, 0]),
    );

    expect([culled(dc.label), culled(fs.label)]).toEqual([false, false]);
  });

  it("keeps the systems off screen undrawn when their states change (regression: new states drew them all)", () => {
    const { canvas } = drawn();
    canvas.fit([dc.id], false);

    canvas.setStates({ [red.id]: "compromised" });

    expect([culled(red.label), badge(red.label).classList.contains("state-compromised")]).toEqual([true, true]);
  });
});

describe("following the keyboard", () => {
  it("brings a system focused off screen to the middle of the screen", () => {
    fakeAnimationClock();
    const { canvas } = drawn();
    canvas.fit([dc.id], false);

    badge(red.label).focus();
    vi.advanceTimersByTime(CAMERA_DONE_MS);

    const [x, y] = centreOf(cameraOf(canvas));
    const [rx, ry] = canvas.pos(red);
    expect(x).toBeCloseTo(rx, 6);
    expect(y).toBeCloseTo(ry, 6);
  });

  it("draws a system focused off screen once the camera has brought it into view", () => {
    fakeAnimationClock();
    const { canvas } = drawn();
    canvas.fit([dc.id], false);

    badge(red.label).focus();
    vi.advanceTimersByTime(CAMERA_DONE_MS);

    expect(culled(red.label)).toBe(false);
  });

  it("leaves the camera where it is for a system a press focused, so a click lands where it was aimed (regression: a click near the edge moved the map)", () => {
    fakeAnimationClock();
    const { canvas } = drawn();
    canvas.fit([dc.id], false);
    const before = cameraOf(canvas);
    fireEvent.pointerDown(badge(red.label));

    badge(red.label).focus();
    vi.advanceTimersByTime(CAMERA_DONE_MS);

    expect(cameraOf(canvas)).toEqual(before);
  });

  it("leaves the camera where it is for a focused system already on screen", () => {
    fakeAnimationClock();
    const { canvas } = drawn();
    canvas.fit([dc.id], false);
    const before = cameraOf(canvas);

    badge(dc.label).focus();
    vi.advanceTimersByTime(CAMERA_DONE_MS);

    expect(cameraOf(canvas)).toEqual(before);
  });
});

describe("while the camera moves", () => {
  it("marks the map moving while the wheel turns, and still once it has stopped for a moment", () => {
    fakeAnimationClock();
    const { canvas } = drawn();
    vi.advanceTimersByTime(VIEW.settleFrames * FAKE_FRAME_MS);

    fireEvent.wheel(canvas.svg, { deltaY: -100 });
    const moving = canvas.root.classList.contains(VIEW_CLASS.moving);
    vi.advanceTimersByTime(VIEW.settleFrames * FAKE_FRAME_MS);

    expect([moving, canvas.root.classList.contains(VIEW_CLASS.moving)]).toEqual([true, false]);
  });

  it("leaves the map still for a press on it that never moves, so a click lands where it was aimed", () => {
    fakeAnimationClock();
    const { canvas } = drawn();
    vi.advanceTimersByTime(VIEW.settleFrames * FAKE_FRAME_MS);

    fireEvent(canvas.svg, mouse("mousedown", [100, 100]));
    fireEvent(window, mouse("mouseup", [100, 100]));

    expect(canvas.root).not.toHaveClass(VIEW_CLASS.moving);
  });
});

describe("halos", () => {
  it("draws no halo for a system with no events", () => {
    drawn();

    expect(badge("ESX-01").querySelector(".nm-halo")).toHaveClass("cold");
  });

  it("draws the halo of a system with a recent event", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse(dc.last_event_at!));

    drawn();

    expect(badge("DC-01").querySelector(".nm-halo")).not.toHaveClass("cold");
  });
});
