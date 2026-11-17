// How much of the map is drawn for what the camera shows. A laptop could not draw a map of thousands of systems as
// fast as a zoom or a pan moved it, so the screen showed parts of the map at the old position, or not drawn yet. Each
// of these cuts the work a frame takes (the map's stylesheets do the drawing; this decides the classes they key on):
// - zoomed far out, a system is drawn as its badge alone, its icon and count a few pixels across (`nm-far`);
// - systems well off screen are not drawn (`nm-culled`). Their groups stay, empty, so Tab and screen readers still
//   reach every system, and a system (or any part of the map) the keyboard focuses is brought into view;
// - while the camera moves, and a moment after, nothing under the pointer reacts and lines are drawn solid
//   (`nm-moving`): hit-testing thousands of systems and dashing hundreds of lines cost more per frame than drawing.
// Measured on a 2,000-system map, a zoom and a pan in Chrome with the CPU slowed four times and the display at 150%:
// 22 s of work seen whole and 39 s zoomed in before, 7 s and 8.5 s after (with edges and lines faded by their stroke,
// map-canvas.css). At full speed, frames a second seen whole and zoomed in went from 25 and 10 to 59 and 57 in Chrome,
// 24 and 6 to 36 and 35 in Firefox, and 5 and 3.5 to 20 and 20 in WebKit.

import { HALF, insetRightOf, labelsShown, NODE, type Point, type Viewport } from "./canvasModel";

/** The camera: d3-zoom's transform, a point on screen being the world point times `k`, plus (`x`, `y`). */
export interface Camera {
  readonly x: number;
  readonly y: number;
  readonly k: number;
}

/** A part of the world, in world units. */
export interface Rect {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

export const VIEW = Object.freeze({
  /** Systems are drawn this share of the screen beyond each of its edges, so a pan of up to that much, or a zoom out
   * of up to twice as far, draws no system anew. */
  margin: HALF,
  /** Zoomed in this many times since the systems drawn were decided, they are decided again (fewer show). */
  recullZoom: 2,
  /** World units around a system's centre that its badge, halo, label and count reach. */
  systemReach: 80,
  /** The map counts as moving until this many frames are drawn without the camera moving: about 160 ms at 60 frames a
   * second (d3-zoom ends a wheel gesture 150 ms after its last turn, so a slow scroll stays one move), and longer where
   * frames are slow. A wait in milliseconds ran out between every two frames in Chrome with the CPU slowed four times,
   * so each frame drew the dashes back, then took them away. */
  settleFrames: 10,
});

/** The classes the view puts on the map's root (`far`, `moving`) and on the groups of systems it does not draw. */
export const VIEW_CLASS = Object.freeze({ far: "nm-far", moving: "nm-moving", culled: "nm-culled" });

/** The world the screen shows under camera `c`. */
export function shownRect(c: Camera, size: { width: number; height: number }): Rect {
  return { x0: -c.x / c.k, y0: -c.y / c.k, x1: (size.width - c.x) / c.k, y1: (size.height - c.y) / c.k };
}

/** `r` grown on every side by `share` of its width and height, plus `pad` world units. */
export function grown(r: Rect, share: number, pad = 0): Rect {
  const dx = (r.x1 - r.x0) * share + pad;
  const dy = (r.y1 - r.y0) * share + pad;
  return { x0: r.x0 - dx, y0: r.y0 - dy, x1: r.x1 + dx, y1: r.y1 + dy };
}

/** Whether all of `inner` is inside `outer`. */
export function contains(outer: Rect, inner: Rect): boolean {
  return inner.x0 >= outer.x0 && inner.y0 >= outer.y0 && inner.x1 <= outer.x1 && inner.y1 <= outer.y1;
}

/** Whether world point `p` is inside `r`. */
export function holds(r: Rect, [x, y]: Point): boolean {
  return x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1;
}

/** Where world point `p` is on screen under camera `c`, in pixels from the map's top left. */
export function toScreen(c: Camera, [x, y]: Point): Point {
  return [x * c.k + c.x, y * c.k + c.y];
}

/** The world point under screen point `p` with camera `c`. */
export function toWorld(c: Camera, [x, y]: Point): Point {
  return [(x - c.x) / c.k, (y - c.y) / c.k];
}

/** The box `r` around point `p`, on every side. */
export function around([x, y]: Point, r: number): Rect {
  return { x0: x - r, y0: y - r, x1: x + r, y1: y + r };
}

/** Whether all of `box` (screen pixels) is on the part of `screen` its overlays leave. */
export function onScreen(screen: Viewport, box: Rect): boolean {
  return contains({ x0: 0, y0: screen.insetTop, x1: screen.width - insetRightOf(screen), y1: screen.height }, box);
}

/** Camera `c` moved, at the same zoom, to put world point `p` in the middle of the part of `screen` its overlays
 * leave. */
export function centredOn(c: Camera, screen: Viewport, [x, y]: Point): Camera {
  const cx = (screen.width - insetRightOf(screen)) * HALF;
  const cy = screen.insetTop + (screen.height - screen.insetTop) * HALF;
  return { k: c.k, x: cx - x * c.k, y: cy - y * c.k };
}

/** A system the view decides for: its group, where it is (world units), and whether it is drawn wherever it is. */
export interface ViewSystem {
  readonly g: Element;
  readonly at: Point;
  readonly keep: boolean;
}

/** What the view asks of the map. */
export interface ViewHooks {
  /** Every system drawn on the map. */
  systems: () => Iterable<ViewSystem>;
  /** Move the camera to `c`, easing unless the viewer asked for less motion. */
  moveTo: (c: Camera) => void;
}

/** Decides, as the camera moves, how much of the map is drawn: the classes on the map's root, and on each system's
 * group. */
export class MapView {
  private camera: Camera | null = null;
  private screen: Viewport | null = null;
  /** The world the drawn systems cover, and the zoom that was decided at. */
  private covered: { rect: Rect; k: number } | null = null;
  /** Frames drawn since the camera last moved, while waiting for it to settle (null when it has). */
  private stillFrames: number | null = null;
  private frame = 0;
  /** Whether the last press or key on the page was a pointer's. Browsers focus a system a press lands on: the map
   * follows only the keyboard's focus, not that, which would move the map from under the pointer. */
  private pointing = false;
  private readonly onPointer = (): void => {
    this.pointing = true;
  };
  private readonly onKey = (): void => {
    this.pointing = false;
  };

  constructor(
    private readonly root: Element,
    private readonly hooks: ViewHooks,
  ) {
    root.ownerDocument.addEventListener("pointerdown", this.onPointer, true);
    root.ownerDocument.addEventListener("keydown", this.onKey, true);
  }

  /** The camera moved to `c`: mark the map far out or not, and moving; draw more of it once the screen reaches past
   * the systems drawn. */
  moved(c: Camera): void {
    this.camera = c;
    this.root.classList.toggle(VIEW_CLASS.far, !labelsShown(c.k));
    this.root.classList.add(VIEW_CLASS.moving);
    if (this.stillFrames === null) this.frame = requestAnimationFrame(() => this.countStill());
    this.stillFrames = 0;
    if (this.stale(c)) this.cull();
  }

  /** The map was given a size (in pixels, with its overlays' room). */
  resized(screen: Viewport): void {
    this.screen = screen;
    this.cull();
  }

  /** Decide again which systems are drawn: after new data, a drag or a new selection. */
  refresh(): void {
    this.cull();
  }

  /** The keyboard focused `target`: when it is a part of the map (a system, a tile's label strip or button, a
   * summary) not all on screen, bring it to the middle. */
  focused(target: EventTarget | null): void {
    const { camera, screen } = this;
    if (!camera || !screen || this.pointing || !(target instanceof Element)) return;
    const box = this.boxOf(target, camera);
    if (!box || onScreen(screen, box)) return;
    const middle: Point = [(box.x0 + box.x1) * HALF, (box.y0 + box.y1) * HALF];
    this.hooks.moveTo(centredOn(camera, screen, toWorld(camera, middle)));
  }

  /** Stop waiting for the camera to settle, and listening for presses and keys. */
  destroy(): void {
    cancelAnimationFrame(this.frame);
    this.stillFrames = null;
    this.root.ownerDocument.removeEventListener("pointerdown", this.onPointer, true);
    this.root.ownerDocument.removeEventListener("keydown", this.onKey, true);
  }

  /** Where a part of the map is on screen (pixels): a system's badge, from where it is, since a system not drawn has
   * an empty group; any other part's own box. None for what is not on the map, or not drawn. */
  private boxOf(target: Element, c: Camera): Rect | null {
    for (const s of this.hooks.systems()) if (s.g === target) return around(toScreen(c, s.at), NODE.radius * c.k);
    if (!this.root.contains(target)) return null;
    const r = target.getBoundingClientRect();
    if (!r.width && !r.height) return null;
    const origin = this.root.getBoundingClientRect();
    return { x0: r.left - origin.left, y0: r.top - origin.top, x1: r.right - origin.left, y1: r.bottom - origin.top };
  }

  /** Count a frame drawn without the camera moving; once enough are, the camera has stopped: draw only what is near
   * the screen now. */
  private countStill(): void {
    if (this.stillFrames === null) return;
    this.stillFrames += 1;
    if (this.stillFrames < VIEW.settleFrames) {
      this.frame = requestAnimationFrame(() => this.countStill());
      return;
    }
    this.stillFrames = null;
    this.root.classList.remove(VIEW_CLASS.moving);
    this.cull();
  }

  /** Whether the screen under `c` reaches past the systems drawn, or has zoomed in far enough to draw fewer. */
  private stale(c: Camera): boolean {
    if (!this.covered || !this.screen) return true;
    return !contains(this.covered.rect, shownRect(c, this.screen)) || c.k > this.covered.k * VIEW.recullZoom;
  }

  /** Draw the systems near the screen, and those kept drawn wherever they are; leave every other one's group empty. */
  private cull(): void {
    const { camera, screen } = this;
    if (!camera || !screen) return;
    const rect = grown(shownRect(camera, screen), VIEW.margin);
    this.covered = { rect, k: camera.k };
    const reach = grown(rect, 0, VIEW.systemReach);
    for (const s of this.hooks.systems()) s.g.classList.toggle(VIEW_CLASS.culled, !s.keep && !holds(reach, s.at));
  }
}
