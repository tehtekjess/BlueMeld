// The link chart's camera: pan and zoom with the mouse or touch, the zoom buttons, a double-click's
// step about the pointer, fitting every node into view, and going to one node (animated unless the
// viewer prefers reduced motion).

import { zoom, zoomIdentity, zoomTransform, type D3ZoomEvent, type ZoomBehavior, type ZoomTransform } from "d3-zoom";
import { personMoves } from "@shared/map/clickSteps";
import type { Layer, Point, SimNode, SvgRoot } from "./chartTypes";
import { CAMERA, DRAG_CLICK_DISTANCE, ZOOM, coord, half } from "./geometry";
import { prefersReducedMotion } from "./motion";

interface Bounds {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** The box round the nodes, with room for group labels above (chart units). */
function bounds(nodes: readonly SimNode[]): Bounds {
  return {
    x0: Math.min(...nodes.map((n) => coord(n.x) - half(n.w))),
    x1: Math.max(...nodes.map((n) => coord(n.x) + half(n.w))),
    y0: Math.min(...nodes.map((n) => coord(n.y) - half(n.h))) - CAMERA.labelRoom,
    y1: Math.max(...nodes.map((n) => coord(n.y) + half(n.h))),
  };
}

/**
 * The transform that centres `b` in a `width` × `height` box, inside margins kept in screen pixels
 * (the banners sit at the top, however far out the fit is), no larger than the maximum scale.
 */
function fitTransform(b: Bounds, width: number, height: number): ZoomTransform {
  // a box too small for the margins keeps half of itself for the chart
  const w = Math.max(half(width), width - CAMERA.marginX - CAMERA.marginX);
  const h = Math.max(half(height), height - CAMERA.marginTop - CAMERA.marginBottom);
  const k = Math.min(w / Math.max(1, b.x1 - b.x0), h / Math.max(1, b.y1 - b.y0), CAMERA.maxScale) * CAMERA.fill;
  const x = CAMERA.marginX + half(w) - half(k * (b.x0 + b.x1));
  const y = CAMERA.marginTop + half(h) - half(k * (b.y0 + b.y1));
  return zoomIdentity.translate(x, y).scale(k);
}

function easeOutCubic(progress: number): number {
  return 1 - Math.pow(1 - progress, CAMERA.easeExponent);
}

/** Pan, zoom and fit for one chart. */
export class ChartCamera {
  /** Whether the chart has been fitted to its box yet; until then, a resize fits it again. */
  fitted = false;
  private readonly behaviour: ZoomBehavior<SVGSVGElement, unknown>;
  /** The furthest out the zoom goes: `ZOOM.min`, or further when a fit needed it (a large chart). */
  private minK: number = ZOOM.min;
  private animation = 0;
  /** Where the move in progress ends, or null when the camera is still: a zoom step starts from
   * there, so quick steps add up rather than each starting from part of the way. */
  private heading: ZoomTransform | null = null;
  /** Runs once the camera is still (`whenStill`). */
  private onStill: (() => void) | null = null;

  /**
   * Zooms `viewport` inside `root`; below a scale the root gets the class "far" (less detail), and
   * further out "overview" (group names only). `onZoom` hears every move.
   */
  constructor(
    private readonly root: SvgRoot,
    viewport: Layer,
    private readonly host: HTMLElement,
    onZoom: (t: ZoomTransform) => void = () => undefined,
  ) {
    this.behaviour = zoom<SVGSVGElement, unknown>()
      .scaleExtent([ZOOM.min, ZOOM.max])
      // a press that moves no further than a click's jitter is still a click (d3's default would swallow it)
      .clickDistance(DRAG_CLICK_DISTANCE);
    const byPerson = personMoves(this.behaviour);
    this.behaviour.on("zoom", (ev: D3ZoomEvent<SVGSVGElement, unknown>) => {
      // a person's wheel, drag or pinch stops a move in progress, which would otherwise undo it frame by frame
      if (byPerson(ev)) this.stop();
      viewport.attr("transform", ev.transform.toString());
      root.classed("far", ev.transform.k < ZOOM.farBelow).classed("overview", ev.transform.k < ZOOM.overviewBelow);
      onZoom(ev.transform);
    });
    // d3's own double-click zoom goes: a double-click on a node expands it or releases its pin, and
    // one on the background steps (interaction.ts calls zoomAt)
    root.call(this.behaviour).on("dblclick.zoom", null);
  }

  /** Where the camera is now. */
  get transform(): ZoomTransform {
    const svg = this.root.node();
    return svg ? zoomTransform(svg) : zoomIdentity;
  }

  /**
   * Fits `nodes` into the host's box. Does nothing while there are no nodes or the box has no size.
   * A fit of the whole chart (`whole`) sets how far out the zoom goes: `ZOOM.min`, or further when
   * the chart needs it, so zooming out from the fit never jumps in.
   */
  fit(nodes: readonly SimNode[], animate: boolean, whole = true): void {
    const r = this.host.getBoundingClientRect();
    if (!nodes.length || !r.width || !r.height) return;
    this.fitted = true;
    const target = fitTransform(bounds(nodes), r.width, r.height);
    if (whole) {
      this.minK = Math.min(ZOOM.min, target.k);
      this.behaviour.scaleExtent([this.minK, ZOOM.max]);
    }
    if (!animate || prefersReducedMotion) {
      this.stop();
      this.behaviour.transform(this.root, target);
      return;
    }
    this.animateTo(target);
  }

  /** Zooms by `factor` (above 1 zooms in) round the middle of the chart, at once: a zoom button. */
  zoomBy(factor: number): void {
    const r = this.host.getBoundingClientRect();
    const target = this.stepped(factor, [half(r.width), half(r.height)]);
    this.stop();
    this.behaviour.transform(this.root, target);
  }

  /** Zooms by `factor` keeping the point `at` (pixels from the chart's top left) where it is: a double-click's step. */
  zoomAt(factor: number, at: readonly [number, number]): void {
    this.moveTo(this.stepped(factor, at), CAMERA.stepMs);
  }

  /** Runs `then` once the camera is still: now, or when the move in progress ends. */
  whenStill(then: () => void): void {
    if (this.heading) this.onStill = then;
    else then();
  }

  /**
   * A step of the zoom: to `factor` times the scale the camera is heading for (so quick steps add
   * up), keeping the point under `at` where it is on the screen now.
   */
  private stepped(factor: number, at: readonly [number, number]): ZoomTransform {
    const now = this.transform;
    const k = this.clampScale((this.heading ?? now).k * factor);
    const [px, py] = at;
    return zoomIdentity.translate(px - ((px - now.x) * k) / now.k, py - ((py - now.y) * k) / now.k).scale(k);
  }

  /** Stops the move in progress where it is. */
  private stop(): void {
    cancelAnimationFrame(this.animation);
    this.heading = null;
    const then = this.onStill;
    this.onStill = null;
    then?.();
  }

  /** Centres `p` (chart coordinates), zooming in to at least `minK` so its text can be read. */
  centerOn(p: Point, minK: number): void {
    const r = this.host.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const k = this.clampScale(Math.max(this.transform.k, minK));
    this.moveTo(zoomIdentity.translate(half(r.width) - k * p.x, half(r.height) - k * p.y).scale(k), CAMERA.durationMs);
  }

  /** `k` within the zoom limits. */
  private clampScale(k: number): number {
    return Math.max(this.minK, Math.min(ZOOM.max, k));
  }

  private moveTo(target: ZoomTransform, durationMs: number): void {
    if (prefersReducedMotion) {
      this.stop();
      this.behaviour.transform(this.root, target);
      return;
    }
    this.animateTo(target, durationMs);
  }

  private animateTo(target: ZoomTransform, durationMs: number = CAMERA.durationMs): void {
    const svg = this.root.node();
    if (!svg) return;
    const from = zoomTransform(svg);
    const start = performance.now();
    cancelAnimationFrame(this.animation);
    this.heading = target;
    const step = (now: number): void => {
      const e = easeOutCubic(Math.min(1, (now - start) / durationMs));
      this.behaviour.transform(
        this.root,
        zoomIdentity
          .translate(from.x + (target.x - from.x) * e, from.y + (target.y - from.y) * e)
          .scale(from.k + (target.k - from.k) * e),
      );
      if (e < 1) this.animation = requestAnimationFrame(step);
      else this.stop();
    };
    this.animation = requestAnimationFrame(step);
  }
}
