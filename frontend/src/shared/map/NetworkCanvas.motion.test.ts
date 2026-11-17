// The network map in motion: the camera, panning and zooming by hand, dragging systems, and the
// play-mode trails, travelling markers and ripples. Time is the subject of the animated cases, so
// they run on fake timers (animation frames, the performance clock and timeouts).
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import type { MapData } from "../types";
import {
  badge,
  CAMERA_DONE_MS,
  cameraOf,
  centreOf,
  clickRapidly,
  dragFrom,
  fakeAnimationClock,
  GROWN_WORLD,
  mountCanvas,
  mouse,
  recordedMap,
  recordedNode,
  SCREEN,
  stubPathGeometry,
} from "./canvasTestKit";
import { fitTransform, minScale, worldBounds, ZOOM } from "./canvasModel";
import type { CanvasOptions } from "./NetworkCanvas";

const dc = recordedNode("DC-01");
const fs = recordedNode("FS-01");
const esx = recordedNode("ESX-01");
const web2 = recordedNode("WEB-02");
const red = recordedNode("203.0.113.44");
/** The camera that frames the whole world on the test screen (1000 x 600). */
const WHOLE = { k: 0.576, x: 39.2, y: 12 };
/** The test screen, with no room kept for overlays. */
const VIEW = { ...SCREEN, insetTop: 0, insetRight: 0 };
/** The recorded map in a world grown for a large network. */
const grown: MapData = { ...recordedMap, world: GROWN_WORLD };

/** The recorded map, drawn. */
function drawn(opts: CanvasOptions = {}, data: MapData = recordedMap) {
  const m = mountCanvas(opts);
  m.canvas.setData(data);
  return m;
}

function expectCamera(actual: { x: number; y: number; k: number }, expected: { x: number; y: number; k: number }) {
  expect(actual.k).toBeCloseTo(expected.k, 6);
  expect(actual.x).toBeCloseTo(expected.x, 6);
  expect(actual.y).toBeCloseTo(expected.y, 6);
}

beforeAll(stubPathGeometry);

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe("the camera", () => {
  it("frames the whole world when the map first gets a size", () => {
    const { canvas } = drawn();

    expectCamera(cameraOf(canvas), WHOLE);
    expect(canvas.svg).toHaveAttribute("width", String(SCREEN.width));
    expect(canvas.svg).toHaveAttribute("height", String(SCREEN.height));
  });

  it("frames the whole of the map's own world when the data brings it", () => {
    const { canvas } = drawn({}, grown);

    expectCamera(cameraOf(canvas), fitTransform(worldBounds(GROWN_WORLD), VIEW));
  });

  it("keeps the same part of the map in view when its world grows", () => {
    const { canvas } = drawn();
    canvas.fit([dc.id], false);
    const [x, y] = centreOf(cameraOf(canvas));

    canvas.setData(grown);

    const [gx, gy] = centreOf(cameraOf(canvas));
    expect(gx / GROWN_WORLD.width).toBeCloseTo(x / 1600, 6);
    expect(gy / GROWN_WORLD.height).toBeCloseTo(y / 1000, 6);
  });

  it("leaves the camera alone when new data keeps the world", () => {
    const { canvas } = drawn({}, grown);
    canvas.fit([dc.id], false);
    const moved = cameraOf(canvas);

    canvas.setData({ ...grown, world: { ...GROWN_WORLD, bands: GROWN_WORLD.bands.map((b) => ({ ...b })) } });

    expectCamera(cameraOf(canvas), moved);
  });

  it("waits for a size before framing anything", () => {
    const { canvas } = mountCanvas({}, { width: 0, height: 0 });
    canvas.setData(recordedMap);

    canvas.fit([dc.id], false);

    expect(canvas.svg).not.toHaveAttribute("width");
    expect(canvas.svg.querySelector(".nm-viewport")).not.toHaveAttribute("transform");
  });

  it("frames only once, so a later resize keeps the camera where it was moved", () => {
    const { canvas, resize } = drawn();
    canvas.fit([dc.id], false);
    const moved = cameraOf(canvas);

    resize();

    expectCamera(cameraOf(canvas), moved);
  });

  it("centres the systems asked for, never framing less than the minimum", () => {
    const { canvas } = drawn();

    canvas.fit([dc.id, fs.id], false);

    const camera = cameraOf(canvas);
    expect(camera.k).toBeCloseTo(Math.min(1000 / 520, 600 / 340) * 0.96, 6);
    expect(centreOf(camera)[0]).toBeCloseTo(((dc.x + fs.x) / 2) * 1600, 6);
    expect(centreOf(camera)[1]).toBeCloseTo(dc.y * 1000, 6);
  });

  it("keeps a margin around systems spread wider than the minimum", () => {
    const { canvas } = drawn();

    canvas.fit([red.id, fs.id], false);

    expect(cameraOf(canvas).k).toBeCloseTo((1000 / ((fs.x - red.x) * 1600 + 2 * 90)) * 0.96, 6);
  });

  it.each([
    ["systems not on the map", ["sys_gone"]],
    ["no systems", []],
  ])("frames the whole world for %s", (_case, ids) => {
    const { canvas } = drawn();
    canvas.fit([dc.id], false);

    canvas.fit(ids, false);

    expectCamera(cameraOf(canvas), WHOLE);
  });

  it("leaves room for the overlays at the top and right", () => {
    const { canvas } = drawn({ insetTop: 100, insetRight: 200 });

    expectCamera(cameraOf(canvas), { k: 0.48, x: 16, y: 110 });
  });

  it("eases the camera to its target over the camera time", () => {
    fakeAnimationClock();
    const { canvas } = drawn();

    canvas.fit([dc.id]);
    vi.advanceTimersByTime(300);
    const midway = cameraOf(canvas).k;
    vi.advanceTimersByTime(400);

    expect(midway).toBeGreaterThan(WHOLE.k);
    expect(midway).toBeLessThan(cameraOf(canvas).k);
    expect(centreOf(cameraOf(canvas))[0]).toBeCloseTo(dc.x * 1600, 6);
  });

  it("drops a camera move when another starts", () => {
    fakeAnimationClock();
    const { canvas } = drawn();
    canvas.fit([dc.id]);
    vi.advanceTimersByTime(100);

    canvas.fit([red.id], false);
    vi.advanceTimersByTime(1000);

    expect(centreOf(cameraOf(canvas))[0]).toBeCloseTo(red.x * 1600, 6);
  });

  it("jumps instead of easing when the viewer asks for less motion", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduce"), media: query }));
    const { canvas } = drawn();

    canvas.fit([dc.id]);

    expect(centreOf(cameraOf(canvas))[0]).toBeCloseTo(dc.x * 1600, 6);
  });

  it.each([
    ["in", 2, WHOLE.k * 2],
    ["out", 0.5, WHOLE.k / 2],
    ["in no further than the limit", 100, 8],
    ["out no further than the limit", 0.01, 0.2],
  ])("zooms %s about the middle of the map", (_case, factor, k) => {
    fakeAnimationClock();
    const { canvas } = drawn();

    canvas.zoomBy(factor);
    vi.advanceTimersByTime(CAMERA_DONE_MS);

    expect(cameraOf(canvas).k).toBeCloseTo(k, 6);
    expect(centreOf(cameraOf(canvas))[0]).toBeCloseTo(centreOf(WHOLE)[0], 6);
  });

  it("zooms out by hand far enough to see all of a large world", () => {
    fakeAnimationClock();
    const { canvas } = drawn({}, grown);

    canvas.zoomBy(0.01);
    vi.advanceTimersByTime(CAMERA_DONE_MS);

    expect(cameraOf(canvas).k).toBeCloseTo(minScale(GROWN_WORLD, VIEW), 6);
  });

  describe("a double-click", () => {
    const at: [number, number] = [200, 150];
    /** The world point under `at` with this camera. */
    const under = (c: { x: number; y: number; k: number }): [number, number] => [
      (at[0] - c.x) / c.k,
      (at[1] - c.y) / c.k,
    ];

    function onMap(opts: CanvasOptions = {}) {
      fakeAnimationClock();
      const m = drawn(opts);
      vi.spyOn(m.canvas.svg, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, SCREEN.width, SCREEN.height));
      return m;
    }

    it("on the empty map zooms a step in where it lands, and with Shift a step out", () => {
      const { canvas } = onMap();
      const point = under(cameraOf(canvas));

      clickRapidly(canvas.svg, at, 2);
      vi.advanceTimersByTime(CAMERA_DONE_MS);
      const zoomed = cameraOf(canvas);
      clickRapidly(canvas.svg, at, 2, { shiftKey: true });
      vi.advanceTimersByTime(CAMERA_DONE_MS);

      expect(zoomed.k).toBeCloseTo(WHOLE.k * ZOOM.step, 6);
      expect(under(zoomed)[0]).toBeCloseTo(point[0], 6);
      expect(under(zoomed)[1]).toBeCloseTo(point[1], 6);
      expect(cameraOf(canvas).k).toBeCloseTo(WHOLE.k, 6);
    });

    it.each([
      ["a column's background", ".nm-band-bg"],
      ["the inside of a subnet's tile", ".nm-subnet"],
    ])("on %s zooms too: it is background", (_case, selector) => {
      const { canvas, host } = onMap();

      clickRapidly(host.querySelector(selector)!, at, 2);
      vi.advanceTimersByTime(CAMERA_DONE_MS);

      expect(cameraOf(canvas).k).toBeCloseTo(WHOLE.k * ZOOM.step, 6);
    });

    it.each([
      ["in", {}, 3],
      ["out", { shiftKey: true }, -3],
    ])(
      "and each further click in quick succession keep zooming %s, from where the camera is heading",
      (_case, keys, steps) => {
        const { canvas } = onMap();
        canvas.zoomBy(1 / WHOLE.k); // at 100%, with room to zoom either way
        vi.advanceTimersByTime(CAMERA_DONE_MS);
        const start = cameraOf(canvas).k;

        clickRapidly(canvas.svg, at, 4, keys); // before any step has finished
        vi.advanceTimersByTime(CAMERA_DONE_MS);

        expect(cameraOf(canvas).k).toBeCloseTo(start * ZOOM.step ** steps, 6);
      },
    );

    it("keep adding steps when clicks are held as long as a hand holds them, and the hand moves a pixel (regression: the frames drawn meanwhile stopped the step)", () => {
      const { canvas } = onMap();
      canvas.zoomBy(1 / WHOLE.k);
      vi.advanceTimersByTime(CAMERA_DONE_MS);
      const start = cameraOf(canvas).k;
      let jitter = 0;

      clickRapidly(canvas.svg, at, 4, {
        whileHeld: () => {
          vi.advanceTimersByTime(CAMERA_DONE_MS / 8);
          jitter = 1 - jitter;
          fireEvent(window, mouse("mousemove", [at[0] + jitter, at[1]]));
          vi.advanceTimersByTime(CAMERA_DONE_MS / 8);
        },
      });
      vi.advanceTimersByTime(CAMERA_DONE_MS);

      expect(cameraOf(canvas).k).toBeCloseTo(start * ZOOM.step ** 3, 6);
    });

    it("on a system leaves the zoom alone", () => {
      const { canvas } = onMap();

      clickRapidly(badge("DC-01"), at, 2);
      vi.advanceTimersByTime(CAMERA_DONE_MS);

      expect(cameraOf(canvas).k).toBeCloseTo(WHOLE.k, 6);
    });

    it("leaves a map that doesn't pan or zoom where it is", () => {
      const { canvas } = onMap({ interactive: false });

      clickRapidly(canvas.svg, at, 2);
      vi.advanceTimersByTime(CAMERA_DONE_MS);

      expect(cameraOf(canvas).k).toBeCloseTo(WHOLE.k, 6);
    });
  });

  it.each([
    [
      "shows only highlighted labels on a large map seen whole, its badges too small to read them by",
      grown,
      null,
      true,
    ],
    ["keeps every label on a large map zoomed in", grown, [dc.id], false],
    ["keeps every label on a small map seen whole", recordedMap, null, false],
  ])("%s", (_case, data, ids, far) => {
    const { canvas } = drawn({}, data);

    canvas.fit(ids, false);

    expect(canvas.root.classList.contains("nm-far")).toBe(far);
  });

  it("hides labels on a small map zoomed out far enough", () => {
    fakeAnimationClock();
    const { canvas } = drawn();

    canvas.zoomBy(0.5);
    vi.advanceTimersByTime(CAMERA_DONE_MS);

    expect(canvas.root).toHaveClass("nm-far");
  });

  it("hides the tooltip when the camera moves", () => {
    const { canvas, host } = drawn();
    fireEvent.mouseEnter(badge("DC-01"));

    canvas.fit(null, false);

    expect(host.querySelector(".nm-tip")).not.toHaveClass("show");
  });
});

describe("panning and zooming by hand", () => {
  it("zooms with the wheel", () => {
    const { canvas } = drawn();

    fireEvent.wheel(canvas.svg, { deltaY: -100 });

    expect(cameraOf(canvas).k).toBeCloseTo(WHOLE.k * 2 ** 0.2, 6);
  });

  it("zooms faster with ctrl and the wheel", () => {
    const { canvas } = drawn();

    fireEvent.wheel(canvas.svg, { deltaY: -100, ctrlKey: true });

    expect(cameraOf(canvas).k).toBeCloseTo(WHOLE.k * 4, 6);
  });

  it("pans when the background is dragged", () => {
    const { canvas } = drawn();

    dragFrom(canvas.svg, [100, 100], [150, 130]);

    expectCamera(cameraOf(canvas), { ...WHOLE, x: WHOLE.x + 50, y: WHOLE.y + 30 });
  });

  it.each([
    ["a ctrl+drag, which is left to the page", { ctrlKey: true }],
    ["a drag with another button", { button: 2 }],
  ])("does not pan for %s", (_case, init) => {
    const { canvas } = drawn();

    dragFrom(canvas.svg, [100, 100], [150, 130], init);

    expectCamera(cameraOf(canvas), WHOLE);
  });

  it("neither pans nor zooms a map that is not interactive", () => {
    const { canvas } = drawn({ interactive: false });

    fireEvent.wheel(canvas.svg, { deltaY: -100 });
    dragFrom(canvas.svg, [100, 100], [150, 130]);

    expectCamera(cameraOf(canvas), WHOLE);
  });
});

describe("dragging systems", () => {
  it("moves a dragged system and reports where it was put, as shares of the world", () => {
    const onNodeDragEnd = vi.fn();
    const { canvas } = drawn({ draggable: true, onNodeDragEnd });

    dragFrom(badge("DC-01"), [0, 0], [1280, 100]);

    expect(onNodeDragEnd).toHaveBeenCalledWith([{ node_id: dc.id, x: 0.8, y: 0.1 }]);
    expect(canvas.nodeData(dc.id)).toMatchObject({ x: 0.8, y: 0.1 });
    expect(badge("DC-01")).toHaveAttribute("transform", "translate(1280.0,100.0)");
  });

  it.each([
    ["past the bottom right", [5000, 5000], { x: 0.99, y: 0.99 }],
    ["past the top", [1280, -500], { x: 0.8, y: 0.01 }],
    // blue space starts 1040 units in; the badge's 18 stay clear of grey
    ["past its band's column, to the left", [-500, 500], { x: 1058 / 1600, y: 0.5 }],
  ] as const)("keeps a system dragged %s inside the world and its band's column", (_case, to, share) => {
    const onNodeDragEnd = vi.fn();
    drawn({ draggable: true, onNodeDragEnd });

    dragFrom(badge("DC-01"), [0, 0], to);

    expect(onNodeDragEnd).toHaveBeenCalledWith([{ node_id: dc.id, ...share }]);
  });

  it.each([
    ["inside it", [5000, 3000], { x: 0.7813, y: 0.75 }],
    ["past its bottom right", [9000, 9000], { x: 0.99, y: 0.99 }],
  ] as const)("keeps a system dragged %s in the map's own world", (_case, to, share) => {
    const onNodeDragEnd = vi.fn();
    drawn({ draggable: true, onNodeDragEnd }, grown);

    dragFrom(badge("DC-01"), [0, 0], to);

    const [[moved]] = onNodeDragEnd.mock.lastCall as [[{ x: number; y: number }]];
    expect(moved.x).toBeCloseTo(share.x, 4);
    expect(moved.y).toBeCloseTo(share.y, 4);
  });

  it("reports nothing for a press that never moved", () => {
    const onNodeDragEnd = vi.fn();
    drawn({ draggable: true, onNodeDragEnd });

    fireEvent(badge("DC-01"), mouse("mousedown", [10, 10]));
    fireEvent(window, mouse("mouseup", [10, 10]));

    expect(onNodeDragEnd).not.toHaveBeenCalled();
  });

  it("marks the system while it is dragged, and hides the tooltip", () => {
    const { host } = drawn({ draggable: true });
    fireEvent.mouseEnter(badge("DC-01"));

    fireEvent(badge("DC-01"), mouse("mousedown", [0, 0]));

    expect(badge("DC-01")).toHaveClass("dragging");
    expect(host.querySelector(".nm-tip")).not.toHaveClass("show");
  });

  it("drops the mark when the system is let go", () => {
    drawn({ draggable: true });

    dragFrom(badge("DC-01"), [0, 0], [160, 100]);

    expect(badge("DC-01")).not.toHaveClass("dragging");
  });

  it("redraws a host's frame as its guest is dragged away", () => {
    drawn({ draggable: true }, { ...recordedMap, nodes: [esx, web2] });

    dragFrom(badge("WEB-02"), [0, 0], [160, 900]);

    expect(screen.getByText("WEB-02 runs on ESX-01", { selector: "title" })).toBeInTheDocument();
  });

  it("does not move systems on a map that is not draggable", () => {
    const { canvas } = drawn();

    dragFrom(badge("DC-01"), [0, 0], [160, 100]);

    expect(canvas.nodeData(dc.id)).toMatchObject({ x: dc.x, y: dc.y });
  });
});

describe("play mode", () => {
  it.each([
    ["the step being shown, hot", true, "url(#nm-arrow-hot)"],
    ["an earlier step", false, "url(#nm-arrow)"],
  ])("draws a trail for %s", (_case, current, marker) => {
    const { canvas, host } = drawn();

    canvas.addTrail(fs.id, dc.id, "first_contact", current);

    const trail = host.querySelector(".nm-trail")!;
    expect(trail).toHaveClass("style-first-contact");
    expect(trail).toHaveAttribute("marker-end", marker);
    expect(trail.classList.contains("current")).toBe(current);
  });

  it("draws no trail to a system not on the map", () => {
    const { canvas, host } = drawn();

    canvas.addTrail(fs.id, "sys_gone", "movement");

    expect(host.querySelector(".nm-trail")).toBeNull();
  });

  it("clears every trail, marker and ripple", () => {
    fakeAnimationClock();
    const { canvas, host } = drawn();
    canvas.addTrail(fs.id, dc.id, "movement");
    void canvas.animateEdge(fs.id, dc.id, "movement", 1000);
    canvas.ripple(dc.id, "movement");

    canvas.clearTrails();

    expect(host.querySelector(".nm-trail, .nm-anim-path, .nm-marker, .nm-ripple")).toBeNull();
  });

  it("moves a marker along the edge over the time asked for", () => {
    fakeAnimationClock();
    const { canvas, host } = drawn();

    void canvas.animateEdge(fs.id, dc.id, "movement", 1000);
    vi.advanceTimersByTime(500);

    const marker = host.querySelector(".nm-marker")!;
    expect(Number(marker.getAttribute("cx"))).toBeGreaterThan(45);
    expect(Number(marker.getAttribute("cx"))).toBeLessThan(55);
    expect(marker).toHaveAttribute("r", "6");
  });

  it("lands the marker at the end and ripples the target", async () => {
    fakeAnimationClock();
    const { canvas, host } = drawn();
    const landed = vi.fn();

    void canvas.animateEdge(fs.id, dc.id, "movement", 1000).then(landed);
    await vi.advanceTimersByTimeAsync(1100);

    expect(landed).toHaveBeenCalled();
    expect(host.querySelector(".nm-marker")).toBeNull();
    expect(host.querySelector(".nm-ripple")).toHaveAttribute("cx", String(dc.x * 1600));
    expect(host.querySelector<SVGElement>(".nm-anim-path")!.style.strokeDashoffset).toBe("0");
  });

  it("is still travelling just before the time is up", async () => {
    fakeAnimationClock();
    const { canvas } = drawn();
    const landed = vi.fn();

    void canvas.animateEdge(fs.id, dc.id, "movement", 1000).then(landed);
    await vi.advanceTimersByTimeAsync(980);

    expect(landed).not.toHaveBeenCalled();
  });

  it("draws a bigger marker for a first contact", () => {
    fakeAnimationClock();
    const { canvas, host } = drawn();

    void canvas.animateEdge(fs.id, dc.id, "first_contact", 1000);

    expect(host.querySelector(".nm-marker")).toHaveAttribute("r", "8");
  });

  it("stops a marker whose trails were cleared", async () => {
    fakeAnimationClock();
    const { canvas } = drawn();
    const landed = vi.fn();
    void canvas.animateEdge(fs.id, dc.id, "movement", 1000).then(landed);

    canvas.clearTrails();
    await vi.advanceTimersByTimeAsync(20);

    expect(landed).toHaveBeenCalled();
  });

  it.each([
    ["for no time", 0, () => undefined],
    ["when the viewer asks for less motion", 1000, () => vi.stubGlobal("matchMedia", () => ({ matches: true }))],
  ])("draws the whole edge at once %s", async (_case, ms, arrange) => {
    arrange();
    const { canvas, host } = drawn();

    await canvas.animateEdge(fs.id, dc.id, "movement", ms);

    expect(host.querySelector(".nm-marker")).toBeNull();
    expect(host.querySelector<SVGElement>(".nm-anim-path")!.style.strokeDashoffset).toBe("0");
  });

  it("does nothing for an edge to a system not on the map", async () => {
    const { canvas, host } = drawn();

    await canvas.animateEdge(fs.id, "sys_gone", "movement", 1000);

    expect(host.querySelector(".nm-anim-path")).toBeNull();
  });

  it("removes a ripple when its animation is over", () => {
    fakeAnimationClock();
    const { canvas, host } = drawn();

    canvas.ripple(dc.id, "exfil");
    vi.advanceTimersByTime(1399);
    const during = host.querySelectorAll(".nm-ripple.style-exfil").length;
    vi.advanceTimersByTime(1);

    expect(during).toBe(1);
    expect(host.querySelector(".nm-ripple")).toBeNull();
  });

  it.each([
    ["ripple", (c: ReturnType<typeof drawn>["canvas"]) => c.ripple("sys_gone", "exfil")],
    ["pulse", (c: ReturnType<typeof drawn>["canvas"]) => c.pulse("sys_gone", "exfil")],
  ])("draws no %s on a system not on the map", (_case, act) => {
    const { canvas, host } = drawn();

    act(canvas);

    expect(host.querySelector(".nm-ripple")).toBeNull();
  });

  it("pulses a system twice by default, the rings staggered", () => {
    fakeAnimationClock();
    const { canvas, host } = drawn();

    canvas.pulse(dc.id, "compromise");

    const rings = [...host.querySelectorAll<SVGElement>(".nm-ripple")].map((r) => r.style.animationDelay);
    expect(rings).toEqual(["0ms", "380ms"]);
  });

  it("removes each pulse ring when its staggered animation is over", () => {
    fakeAnimationClock();
    const { canvas, host } = drawn();

    canvas.pulse(dc.id, "compromise", 3);
    vi.advanceTimersByTime(1500 + 380);
    const left = [...host.querySelectorAll<SVGElement>(".nm-ripple")].map((r) => r.style.animationDelay);

    expect(left).toEqual(["760ms"]);
  });
});
