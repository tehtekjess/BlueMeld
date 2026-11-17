// Interacting with the network map: pan and zoom, dragging nodes, clicks and keys on nodes, clicks
// and double-clicks on the background, and camera moves.

import { select } from "d3-selection";
import {
  zoom as d3zoom,
  zoomIdentity,
  zoomTransform,
  type D3ZoomEvent,
  type ZoomBehavior,
  type ZoomTransform,
} from "d3-zoom";
import { drag as d3drag, type D3DragEvent } from "d3-drag";
import { DRAG, easeOut, lerp, ZOOM, type Point } from "./canvasModel";
import { bindClickSteps, personMoves } from "./clickSteps";

/** What the map's background reads from the canvas's options, as they are at the click. */
export interface BackgroundOptions {
  /** A click on the empty map, or on a column's background. */
  onBackgroundClick?: () => void;
  /** Whether the map pans and zooms at all. */
  interactive?: boolean;
}

/** What a click can land on that is not background for zooming: what does something itself (systems, collapsed
 * subnets, lines and line rings, a tile's handles). A subnet tile's inside and a column's background are background. */
const OWN_CLICK = ".nm-node, .nm-summary, .nm-line, .nm-line-ring, .nm-tile-strip, .nm-tile-edge, .nm-tile-toggle";

/** Whether a click on `target` is on the map's background, for zooming. */
function onBackground(target: EventTarget | null): boolean {
  return target instanceof Element && !target.closest(OWN_CLICK);
}

/**
 * A click on the empty map or a column's background is `onBackgroundClick`. On an interactive map, a double-click on
 * the background zooms a step in at the pointer, or out with Shift, and so does every further click in quick
 * succession (clickSteps.ts). `zoomAt` zooms by a factor about a point (pixels from the map's top left).
 */
export function bindBackground(
  svg: SVGSVGElement,
  options: () => BackgroundOptions,
  zoomAt: (factor: number, at: Point) => void,
): void {
  svg.addEventListener("click", (e) => {
    const onBand = e.target instanceof Element && e.target.classList.contains("nm-band-bg");
    if (e.target === svg || onBand) options().onBackgroundClick?.();
  });
  bindClickSteps(svg, {
    isBackground: onBackground,
    enabled: () => options().interactive === true,
    step: ZOOM.step,
    zoomAt,
  });
}

/** The parts of a pointer, wheel or touch event the zoom filter reads. */
interface GestureEvent {
  type: string;
  ctrlKey?: boolean;
  button?: number;
}

/** Pan and zoom within the zoom limits. Ctrl+drag and secondary buttons are left to the page
 * (ctrl+wheel still zooms); nothing moves while `isInteractive` says no. A press that moves no further than a
 * click's jitter is still a click (d3's default would swallow it after a pixel). `onZoom` hears each move, and
 * whether a person made it (a wheel, a drag, a pinch) rather than the camera. */
export function makeZoom({
  isInteractive,
  onZoom,
}: {
  isInteractive: () => boolean;
  onZoom: (t: ZoomTransform, byPerson: boolean) => void;
}): ZoomBehavior<SVGSVGElement, unknown> {
  const behaviour = d3zoom<SVGSVGElement, unknown>()
    .scaleExtent([ZOOM.min, ZOOM.max])
    .clickDistance(DRAG.clickDistancePx)
    .filter((ev: GestureEvent) => isInteractive() && (!ev.ctrlKey || ev.type === "wheel") && !ev.button);
  const byPerson = personMoves(behaviour);
  return behaviour.on("zoom", (ev: D3ZoomEvent<SVGSVGElement, unknown>) => onZoom(ev.transform, byPerson(ev)));
}

/** What a drag reports: positions are in world units (d3-drag reports them in the coordinates of the drag's
 * `container`, a layer of the map that is not transformed itself). */
export interface DragHooks {
  /** The press, where the pointer went down. */
  onStart: (x: number, y: number) => void;
  /** The pointer moved, once it is past the click distance from the press. */
  onMove: (x: number, y: number) => void;
  /** `moved` is false when the press never moved past the click distance. */
  onEnd: (moved: boolean) => void;
}

/** Make a node, a tile's handle or a summary draggable. Positions are measured in `container`, a layer that stays
 * on the map for the whole drag: a tile's own group, the default, is drawn anew by a live update, and a pointer
 * measured in a group no longer on the page is in screen pixels. A press that moves `DRAG.clickDistancePx` or less
 * on screen is a click: it moves nothing. */
export function attachDrag(target: SVGElement, container: SVGGElement, hooks: DragHooks): void {
  let press: Point = [0, 0];
  let moved = false;
  const behaviour = d3drag<SVGElement, unknown>()
    .container(container)
    .clickDistance(DRAG.clickDistancePx)
    .on("start", (ev: D3DragEvent<SVGElement, unknown, unknown>) => {
      press = [ev.x, ev.y];
      moved = false;
      hooks.onStart(ev.x, ev.y);
    })
    .on("drag", (ev: D3DragEvent<SVGElement, unknown, unknown>) => {
      const onScreenPx = Math.hypot(ev.x - press[0], ev.y - press[1]) * zoomTransform(container).k;
      moved ||= onScreenPx > DRAG.clickDistancePx;
      if (moved) hooks.onMove(ev.x, ev.y);
    })
    .on("end", () => hooks.onEnd(moved));
  select(target).call(behaviour);
}

export interface NodeHandlers {
  /** A click, or Enter or Space while the node has focus. */
  onActivate: (ev: MouseEvent | KeyboardEvent) => void;
  /** The context menu; when absent, the browser's own menu opens. */
  onContext?: (ev: MouseEvent) => void;
  /** Hovering, for the tooltip. */
  onEnter?: () => void;
  onLeave?: () => void;
}

/** Listen for clicks, keys, the context menu and hovering on a node. */
export function bindNodeEvents(g: SVGGElement, { onActivate, onContext, onEnter, onLeave }: NodeHandlers): void {
  g.addEventListener("click", (e) => {
    e.stopPropagation();
    onActivate(e);
  });
  g.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    onActivate(e);
  });
  g.addEventListener("contextmenu", (e) => {
    if (!onContext) return;
    e.preventDefault();
    onContext(e);
  });
  if (onEnter) g.addEventListener("mouseenter", onEnter);
  if (onLeave) g.addEventListener("mouseleave", onLeave);
}

/** Where a menu opens, in client pixels. */
export interface MenuPoint {
  clientX: number;
  clientY: number;
}

/** What a press on a tile's part does: activate it (a click, Enter or Space) or open its menu (a right-click, the
 * context-menu key, or Shift+F10) at the pointer, or under the part when the keyboard opened it. */
export interface TileHandlers {
  onActivate?: () => void;
  onMenu?: (at: MenuPoint) => void;
}

/** Where a tile's menu opens: at the pointer, or under the part that has the keyboard focus. */
function menuPoint(target: Element, ev: MouseEvent | KeyboardEvent): MenuPoint {
  if (ev instanceof MouseEvent) return { clientX: ev.clientX, clientY: ev.clientY };
  const r = target.getBoundingClientRect();
  return { clientX: r.left, clientY: r.bottom };
}

const MENU_KEYS: ReadonlySet<string> = new Set(["ContextMenu"]);

function isMenuKey(e: KeyboardEvent): boolean {
  return MENU_KEYS.has(e.key) || (e.key === "F10" && e.shiftKey);
}

/** What a key does on a tile's part: the menu keys open its menu; Enter and Space activate it, or open the menu of a
 * part that does nothing else. */
function keyHandler(e: KeyboardEvent, { onActivate, onMenu }: TileHandlers): ((at: MenuPoint) => void) | undefined {
  if (isMenuKey(e)) return onMenu;
  if (e.key !== "Enter" && e.key !== " ") return undefined;
  return onActivate ?? onMenu;
}

/** Listen for clicks, keys and the context menu on a tile's handle, collapse button or summary. A part without
 * `onActivate` opens its menu on Enter and Space too. */
export function bindTileEvents(target: SVGElement, handlers: TileHandlers): void {
  const { onActivate, onMenu } = handlers;
  target.addEventListener("click", (e) => {
    e.stopPropagation();
    onActivate?.();
  });
  target.addEventListener("keydown", (e) => {
    const handler = keyHandler(e, handlers);
    if (!handler) return;
    e.preventDefault();
    e.stopPropagation();
    handler(menuPoint(target, e));
  });
  target.addEventListener("contextmenu", (e) => {
    if (!onMenu) return;
    e.preventDefault();
    e.stopPropagation();
    onMenu(menuPoint(target, e));
  });
}

/** Moves the camera to a transform, easing over a fixed time; a new move cancels the last. */
export class CameraTween {
  private frame = 0;
  private readonly apply: (t: ZoomTransform) => void;
  /** Where the move in progress ends, or null when the camera is still: a zoom step starts from there, so quick
   * steps add up rather than each starting from part of the way. */
  heading: ZoomTransform | null = null;

  /** `apply` sets the zoom transform (and so the view) on each frame. */
  constructor(apply: (t: ZoomTransform) => void) {
    this.apply = apply;
  }

  /** Stop the move in progress, if any. */
  cancel(): void {
    cancelAnimationFrame(this.frame);
    this.heading = null;
  }

  /** Jump to `to`, or ease there from `from` when `animate`. */
  moveTo(from: ZoomTransform, to: ZoomTransform, animate: boolean): void {
    this.cancel();
    if (!animate) {
      this.apply(to);
      return;
    }
    const t0 = performance.now();
    this.heading = to;
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / ZOOM.cameraMs);
      const e = easeOut(t);
      this.apply(zoomIdentity.translate(lerp(from.x, to.x, e), lerp(from.y, to.y, e)).scale(lerp(from.k, to.k, e)));
      if (t < 1) this.frame = requestAnimationFrame(step);
      else this.heading = null;
    };
    this.frame = requestAnimationFrame(step);
  }
}

/** Whether the viewer asked for less motion (never, outside a browser). */
export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
