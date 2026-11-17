// Drawing play mode: trails between nodes, a marker travelling along an edge, and ripples.

import { classToken, curve, DECIMALS, easeInOut, NODE, PLAY, TRIM, type Point } from "./canvasModel";
import { el, type Layers, type SvgAttrs } from "./canvasDraw";

/** A play-mode trail from a to b (`current` draws the step being shown, hot). */
function drawTrail(g: SVGGElement, ends: [Point, Point], style: string, current: boolean): void {
  el(
    "path",
    {
      d: curve(ends[0], ends[1], { bend: PLAY.bend, trimA: TRIM, trimB: TRIM + 1 }),
      class: `nm-trail style-${classToken(style)}${current ? " current" : ""}`,
      "marker-end": current ? "url(#nm-arrow-hot)" : "url(#nm-arrow)",
    },
    g,
  );
}

/** A marker travelling from a to b, drawing the path behind it over `ms` (at once when `instant`);
 * resolves when it lands, after calling `onLand`. */
function travel(
  g: SVGGElement,
  { ends, style, ms, instant }: { ends: [Point, Point]; style: string; ms: number; instant: boolean },
  onLand: () => void,
): Promise<void> {
  const path = el(
    "path",
    {
      d: curve(ends[0], ends[1], { bend: PLAY.bend, trimA: TRIM, trimB: TRIM + 1 }),
      class: `nm-anim-path style-${classToken(style)}`,
    },
    g,
  );
  const len = path.getTotalLength();
  path.style.strokeDasharray = `${len}`;
  path.style.strokeDashoffset = `${len}`;
  const r = style === "first_contact" ? PLAY.firstContactMarkerRadius : PLAY.markerRadius;
  const dot = el("circle", { r, class: `nm-marker style-${classToken(style)}`, filter: "url(#nm-glow)" }, g);
  if (instant) {
    path.style.strokeDashoffset = "0";
    dot.remove();
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const t0 = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - t0) / ms);
      const e = easeInOut(t);
      const p = path.getPointAtLength(e * len);
      dot.setAttribute("cx", p.x.toFixed(DECIMALS.coord));
      dot.setAttribute("cy", p.y.toFixed(DECIMALS.coord));
      path.style.strokeDashoffset = `${(1 - e) * len}`;
      if (t < 1 && dot.isConnected) {
        requestAnimationFrame(tick);
        return;
      }
      dot.remove();
      onLand();
      resolve();
    };
    requestAnimationFrame(tick);
  });
}

/** A ring spreading from a node, removed when its animation is over; `delayMs` staggers pulses. */
function drawRipple(g: SVGGElement, at: Point, style: string, delayMs?: number): void {
  const attrs: SvgAttrs = { cx: at[0], cy: at[1], r: NODE.radius, class: `nm-ripple style-${classToken(style)}` };
  if (delayMs !== undefined) attrs.style = `animation-delay:${delayMs}ms`;
  const c = el("circle", attrs, g);
  setTimeout(() => c.remove(), delayMs === undefined ? PLAY.rippleMs : PLAY.pulseMs + delayMs);
}

/** What play mode asks of the map: the layers it draws in, where a system is (none for one not on the map), and
 * whether the viewer asked for less motion. */
export interface PlayHooks {
  layers: Pick<Layers, "trails" | "anim" | "fx">;
  at: (id: string) => Point | undefined;
  reduceMotion: boolean;
}

/** Play mode on the map: trails, travelling markers, ripples and pulses between its systems. Anything between or on a
 * system not on the map is not drawn. */
export class PlayLayer {
  constructor(private readonly hooks: PlayHooks) {}

  /** Remove every trail, marker and ripple. */
  clear(): void {
    const { trails, anim, fx } = this.hooks.layers;
    for (const g of [trails, anim, fx]) g.replaceChildren();
  }

  /** A trail from one system to another (`current`: the step being shown, drawn hot). */
  trail(from: string, to: string, style: string, current: boolean): void {
    const ends = this.ends(from, to);
    if (ends) drawTrail(this.hooks.layers.trails, ends, style, current);
  }

  /** A marker travelling from one system to another over `ms`, rippling where it lands; resolves when it lands. */
  travel(from: string, to: string, style: string, ms: number): Promise<void> {
    const ends = this.ends(from, to);
    if (!ends) return Promise.resolve();
    const instant = this.hooks.reduceMotion || ms <= 0;
    return travel(this.hooks.layers.anim, { ends, style, ms, instant }, () => this.ripple(to, style));
  }

  /** A ring spreading from a system. */
  ripple(id: string, style: string): void {
    const at = this.hooks.at(id);
    if (at) drawRipple(this.hooks.layers.fx, at, style);
  }

  /** Rings spreading from a system, `repeat` times, one after another. */
  pulse(id: string, style: string, repeat: number): void {
    const at = this.hooks.at(id);
    if (!at) return;
    for (let i = 0; i < repeat; i++) drawRipple(this.hooks.layers.fx, at, style, i * PLAY.pulseStaggerMs);
  }

  private ends(from: string, to: string): [Point, Point] | undefined {
    const a = this.hooks.at(from);
    const b = this.hooks.at(to);
    return a && b ? [a, b] : undefined;
  }
}
