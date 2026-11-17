// Zooming a map by clicking its background: the second click in quick succession (a double-click),
// and every click after it, zooms a step about the pointer, or out with Shift. The browser counts
// the clicks of a sequence (`detail`); a sequence zooms only when its first press was on the
// background, so a double-click on something that changes under the pointer (a collapsed subnet
// that expands) never zooms. While a background sequence goes on, a click that lands on a thing
// (a label that appeared as the map zoomed out) is swallowed: clicking away keeps zooming. Each step
// eases the camera; only a person's own move of the map (`personMoves`) stops it partway.
// Framework-free: the standalone replay player bundles it.

import type { D3ZoomEvent, ZoomBehavior } from "d3-zoom";

/** The second click of a double-click, and every click after it in quick succession. */
const DOUBLE = 2;

export interface ClickStepOptions {
  /** Whether a press or click on `target` is on the background. */
  isBackground: (target: EventTarget | null) => boolean;
  /** Whether the map zooms at all just now. */
  enabled: () => boolean;
  /** The factor of one step in; Shift steps out by its inverse. */
  step: number;
  /** Zooms by `factor` keeping the point `at` (pixels from the map's top left) where it is. */
  zoomAt: (factor: number, at: [number, number]) => void;
}

/** Listens on `svg` (in the capture phase, before anything inside it) for clicks that step the zoom. */
export function bindClickSteps(svg: SVGSVGElement, o: ClickStepOptions): void {
  let fromBackground = false;
  svg.addEventListener(
    "mousedown",
    (e) => {
      if (e.detail < DOUBLE) fromBackground = o.isBackground(e.target);
    },
    true,
  );
  const stepping = (e: MouseEvent): boolean => e.detail >= DOUBLE && fromBackground && o.enabled();
  const swallow = (e: MouseEvent): void => {
    if (o.isBackground(e.target)) return;
    e.stopPropagation();
    e.preventDefault();
  };
  svg.addEventListener(
    "click",
    (e) => {
      if (!stepping(e)) return;
      swallow(e);
      const r = svg.getBoundingClientRect();
      o.zoomAt(e.shiftKey ? 1 / o.step : o.step, [e.clientX - r.left, e.clientY - r.top]);
    },
    true,
  );
  svg.addEventListener(
    "dblclick",
    (e) => {
      if (stepping(e)) swallow(e);
    },
    true,
  );
}

type MapZoom = ZoomBehavior<SVGSVGElement, unknown>;
type MapZoomEvent = D3ZoomEvent<SVGSVGElement, unknown>;

/**
 * Tells whether each of `behaviour`'s moves is a person's (a wheel, a pinch, a drag past its click
 * distance from the press) rather than the camera's own. d3 tags each move with the gesture in
 * progress, so a camera's frame drawn while a click is held comes tagged with the press, and the
 * pixel or two a hand moves during a click comes as a drag: taking either for a person's move would
 * stop a zoom step partway each time a quick run of clicks pressed again. Listens to the behaviour's
 * "start" events for the press.
 */
export function personMoves(behaviour: MapZoom): (ev: MapZoomEvent) => boolean {
  let press: [number, number] | null = null;
  let dragged = false;
  behaviour.on("start.person", (ev: MapZoomEvent) => {
    const source: unknown = ev.sourceEvent;
    if (!(source instanceof MouseEvent) || source.type !== "mousedown") return;
    press = [source.clientX, source.clientY];
    dragged = false;
  });
  return (ev) => {
    const source: unknown = ev.sourceEvent;
    if (!(source instanceof Event) || source.type === "mousedown") return false;
    if (!(source instanceof MouseEvent) || source.type !== "mousemove") return true;
    dragged ||= !press || Math.hypot(source.clientX - press[0], source.clientY - press[1]) > behaviour.clickDistance();
    return dragged;
  };
}
