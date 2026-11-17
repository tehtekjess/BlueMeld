// Test helpers for the network map canvas. jsdom does no layout, so the map's container is given a
// size, its ResizeObserver is one the test fires, and SVG paths get the geometry the travelling
// marker reads. Everything else is the real canvas.
import { vi, type Mock } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import type { MapData, MapNode, MapWorld } from "../types";
import mapFixture from "../../test/fixtures/api/workspace-map.json";
import { HALF } from "./canvasModel";
import { NetworkCanvas, type CanvasOptions } from "./NetworkCanvas";

/** The recorded live map of the demo workspace. */
export const recordedMap = mapFixture as unknown as MapData;

/** A world grown for a large network (the recorded maps fit the smallest): blue space far wider than its
 * narrowest. */
export const GROWN_WORLD: MapWorld = {
  width: 6400,
  height: 4000,
  bands: [
    { band: "red", x0: 0, x1: 496 },
    { band: "grey", x0: 496, x1: 1116 },
    { band: "blue", x0: 1116, x1: 6400 },
  ],
};

/** The size the tests give the map's container, in pixels. */
export const SCREEN = Object.freeze({ width: 1000, height: 600 });

/** The time between animation frames on the fake clock (vi.useFakeTimers). */
export const FAKE_FRAME_MS = 16;

/** The time a camera move eases over (`ZOOM.cameraMs`, 650), and then some. */
export const CAMERA_DONE_MS = 700;

/** Fake the clocks animations run on: animation frames, the performance clock and timeouts. */
export function fakeAnimationClock(): void {
  vi.useFakeTimers({
    toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance", "setTimeout", "clearTimeout"],
  });
}

/** The world point in the middle of the test screen under a camera. */
export function centreOf(c: { x: number; y: number; k: number }): [number, number] {
  return [(SCREEN.width * HALF - c.x) / c.k, (SCREEN.height * HALF - c.y) / c.k];
}

/** A mouse event from this window. (jsdom refuses vitest's window as an event's `view`, and d3 listens on the view
 * for the rest of a drag, so it is set after the event is made.) */
export function mouse(
  type: string,
  [clientX, clientY]: readonly [number, number],
  init: MouseEventInit = {},
): MouseEvent {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, ...init });
  Object.defineProperty(event, "view", { value: window });
  return event;
}

/** The click a browser also sends "dblclick" for: the second in quick succession. */
const DOUBLE_CLICK = 2;

/** `times` clicks on `target` at `at` in quick succession, as a mouse makes them: each press, release and click
 * counts the ones before it (`detail`), and the second also fires "dblclick". Two times is a double-click.
 * `whileHeld` runs while each press is held (time passing, the hand moving). */
export function clickRapidly(
  target: Element,
  at: readonly [number, number],
  times: number,
  { whileHeld = () => undefined, ...init }: MouseEventInit & { whileHeld?: () => void } = {},
): void {
  for (let detail = 1; detail <= times; detail++) {
    target.dispatchEvent(mouse("mousedown", at, { ...init, detail }));
    whileHeld();
    target.dispatchEvent(mouse("mouseup", at, { ...init, detail }));
    target.dispatchEvent(mouse("click", at, { ...init, detail }));
    if (detail === DOUBLE_CLICK) target.dispatchEvent(mouse("dblclick", at, { ...init, detail }));
  }
}

/** A press on `target` that moves to `to` and lets go, as a mouse would. In jsdom a pointer's client point is the
 * world point. */
export function dragFrom(
  target: Element,
  from: readonly [number, number],
  to: readonly [number, number],
  init: MouseEventInit = {},
): void {
  fireEvent(target, mouse("mousedown", from, init));
  fireEvent(window, mouse("mousemove", to));
  fireEvent(window, mouse("mouseup", to));
}

/** The length of every SVG path, in world units (jsdom measures none). */
export const PATH_LENGTH = 100;

export interface MountedCanvas {
  canvas: NetworkCanvas;
  /** The element the map was created in. */
  host: HTMLDivElement;
  /** Tell the map its container was resized, as the browser's ResizeObserver would. */
  resize: () => void;
  /** Called when the map stops observing its size. */
  disconnect: Mock;
}

/** A map in a container of `size`, told its size once (so it frames the world, as in a browser). */
export function mountCanvas(opts: CanvasOptions = {}, size: { width: number; height: number } = SCREEN): MountedCanvas {
  const callbacks: (() => void)[] = [];
  const disconnect = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = disconnect;
      constructor(cb: () => void) {
        callbacks.push(cb);
      }
    },
  );
  const host = document.createElement("div");
  document.body.appendChild(host);
  const canvas = new NetworkCanvas(host, opts);
  vi.spyOn(canvas.root, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, size.width, size.height));
  const resize = (): void => {
    for (const cb of callbacks) cb();
  };
  resize();
  return { canvas, host, resize, disconnect };
}

/** The camera: the zoom transform the map's viewport is drawn with (identity before any). */
export function cameraOf(canvas: NetworkCanvas): { x: number; y: number; k: number } {
  const t = canvas.svg.querySelector(".nm-viewport")?.getAttribute("transform") ?? "";
  const m = /translate\(([^,]+),([^)]+)\) scale\(([^)]+)\)/.exec(t);
  return m ? { x: Number(m[1]), y: Number(m[2]), k: Number(m[3]) } : { x: 0, y: 0, k: 1 };
}

/** The recorded system with this label. */
export function recordedNode(label: string): MapNode {
  const n = recordedMap.nodes.find((x) => x.label === label);
  if (!n) throw new Error(`No recorded system is labelled ${label}`);
  return n;
}

/** A system's badge on the map, found by the name screen readers hear. */
export function badge(label: string): HTMLElement {
  return screen.getByLabelText((name) => name.startsWith(`${label}:`));
}

/** Give SVG elements the path geometry jsdom lacks: every path is a straight line along x. */
export function stubPathGeometry(): void {
  Reflect.set(SVGElement.prototype, "getTotalLength", () => PATH_LENGTH);
  Reflect.set(SVGElement.prototype, "getPointAtLength", (l: number) => ({ x: l, y: 0 }));
}
