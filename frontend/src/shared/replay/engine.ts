// Play-mode engine: steps through a keyframe document on a NetworkCanvas. Framework-free so
// the React player and the standalone HTML replay share it.

import type { Animation, Keyframes, NodeState, Step } from "../types";
import type { NetworkCanvas } from "../map/NetworkCanvas";

export type Speed = "slow" | "normal" | "fast";
/** How long each step stays up while playing, by speed. */
export const SPEED_MS: Record<Speed, number> = { slow: 4200, normal: 2500, fast: 1200 };

/** A marker travels for this share of the step's time, and never longer than `maxMs`. */
const TRAVEL = Object.freeze({ share: 0.55, maxMs: 1400 });
/** In time mode a step waits in proportion to the time it covers, within these multiples of the
 * speed's delay. */
const TIME_MODE = Object.freeze({ minFactor: 0.4, maxFactor: 6 });
/** The first step starts almost at once when play is pressed. */
const FIRST_STEP_DELAY_MS = 150;
/** A looping replay pauses this long on the empty map before it starts again. */
const LOOP_RESTART_MS = 700;

export interface EngineState {
  /** 0 = before the first step; 1..N = after step n. */
  index: number;
  playing: boolean;
  speed: Speed;
  loop: boolean;
  pauseEach: boolean;
  timeMode: "event" | "time";
  fitAll: boolean;
}

type EdgeAnimation = Animation & { from: string; to: string };

function isEdge(a: Animation): a is EdgeAnimation {
  return a.type === "edge" && !!a.from && !!a.to;
}

/** The time from the start a step happened at, in seconds, when it is known. */
function elapsedOf(s: Step | undefined): number | null {
  return s?.elapsed_s ?? null;
}

/** Every node a step's animations touch. */
function involvedNodes(s: Step | null): Set<string> {
  const involved = new Set<string>();
  for (const a of s?.animations ?? []) for (const n of [a.from, a.to, a.node]) if (n) involved.add(n);
  return involved;
}

export class ReplayEngine {
  readonly kf: Keyframes;
  private readonly canvas: NetworkCanvas;
  state: EngineState = {
    index: 0,
    playing: false,
    speed: "normal",
    loop: false,
    pauseEach: false,
    timeMode: "event",
    fitAll: false,
  };
  private readonly listeners = new Set<(s: EngineState, step: Step | null) => void>();
  private timer: number | null = null;
  /** Bumped on every render, so an animation that lands after the next render does nothing. */
  private token = 0;

  constructor(kf: Keyframes, canvas: NetworkCanvas) {
    this.kf = kf;
    this.canvas = canvas;
    canvas.setData({ nodes: kf.nodes, world: kf.world, edges: kf.static_edges, subnets: kf.subnets });
    canvas.showLiveEdges(true);
    void this.render(false);
  }

  get total(): number {
    return this.kf.steps.length;
  }

  /** The step last shown (null before the first). */
  get step(): Step | null {
    return this.state.index > 0 ? (this.kf.steps[this.state.index - 1] ?? null) : null;
  }

  /** Call `fn` now and on every change; returns the unsubscribe function. */
  subscribe(fn: (s: EngineState, step: Step | null) => void): () => void {
    this.listeners.add(fn);
    fn(this.state, this.step);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private emit(): void {
    for (const l of this.listeners) l(this.state, this.step);
  }

  /** Change settings (speed, loop, pause on each step, time mode, fit all). */
  set(patch: Partial<EngineState>): void {
    this.state = { ...this.state, ...patch };
    if ("fitAll" in patch) this.camera(true);
    this.emit();
  }

  /** Stop playing and drop every listener. */
  destroy(): void {
    this.pause();
    this.listeners.clear();
  }

  // ---- rendering ----------------------------------------------------------------------

  private statesAt(i: number): Record<string, NodeState> {
    if (i <= 0) return {};
    return this.kf.steps[i - 1]?.node_states ?? {};
  }

  private camera(animate: boolean): void {
    const s = this.step;
    if (this.state.fitAll || !s) this.canvas.fit(null, animate);
    else this.canvas.fit(s.camera.fit, animate);
  }

  /** Draw the state after step `index`: faded trails for earlier steps, the current step's
   * edges highlighted (animated when `animate`). */
  private async render(animate: boolean): Promise<void> {
    const tok = ++this.token;
    const i = this.state.index;
    this.drawEarlierTrails(i);
    const s = this.step;
    this.canvas.highlight(involvedNodes(s));
    this.camera(animate);
    if (!s) {
      this.canvas.setStates({});
      return;
    }
    // Show the state before this step while the marker travels, then land.
    this.canvas.setStates(animate ? this.statesAt(i - 1) : s.node_states);
    const runs = this.playStep(s, animate, tok);
    if (!animate) return;
    await Promise.all(runs);
    if (tok !== this.token) return;
    this.canvas.setStates(s.node_states);
  }

  private drawEarlierTrails(i: number): void {
    this.canvas.clearTrails();
    for (const earlier of this.kf.steps.slice(0, Math.max(0, i - 1))) {
      for (const a of earlier.animations) if (isEdge(a)) this.canvas.addTrail(a.from, a.to, a.style);
    }
  }

  /** The step's edges (travelling markers when `animate`, else drawn at once) and pulses. */
  private playStep(s: Step, animate: boolean, tok: number): Promise<void>[] {
    const ms = Math.min(TRAVEL.maxMs, SPEED_MS[this.state.speed] * TRAVEL.share);
    const runs: Promise<void>[] = [];
    for (const a of s.animations) {
      if (isEdge(a)) {
        if (animate) runs.push(this.travel(a, ms, tok));
        else this.canvas.addTrail(a.from, a.to, a.style, true);
      } else if (a.type === "pulse" && a.node && animate) {
        this.canvas.pulse(a.node, a.style);
      }
    }
    return runs;
  }

  private async travel(a: EdgeAnimation, ms: number, tok: number): Promise<void> {
    await this.canvas.animateEdge(a.from, a.to, a.style, ms);
    if (tok === this.token) this.canvas.addTrail(a.from, a.to, a.style, true);
  }

  // ---- transport ----------------------------------------------------------------------

  /** Show the state after step `i` (clamped), animating the step when `animate`. */
  goTo(i: number, animate = false): void {
    const idx = Math.max(0, Math.min(this.total, i));
    this.state = { ...this.state, index: idx };
    void this.render(animate && idx > 0);
    this.emit();
  }

  forward(): void {
    if (this.state.index >= this.total) return;
    this.goTo(this.state.index + 1, true);
  }

  back(): void {
    this.goTo(this.state.index - 1, false);
  }

  home(): void {
    this.pause();
    this.goTo(0);
  }

  end(): void {
    this.pause();
    this.goTo(this.total);
  }

  /** Jump to the first red-to-blue contact, if the replay has one. */
  jumpToFirstContact(): void {
    const s = this.kf.first_contact_step;
    if (s) {
      this.pause();
      this.goTo(s, true);
    }
  }

  toggle(): void {
    if (this.state.playing) this.pause();
    else this.play();
  }

  /** Play from here, or from the start when on the last step. Already playing, it changes nothing:
   * a second chain of timers would play the steps twice as fast. */
  play(): void {
    if (this.total === 0 || this.state.playing) return;
    if (this.state.index >= this.total) this.goTo(0);
    this.state = { ...this.state, playing: true };
    this.emit();
    this.tick(true);
  }

  pause(): void {
    if (this.timer) window.clearTimeout(this.timer);
    this.timer = null;
    if (this.state.playing) {
      this.state = { ...this.state, playing: false };
      this.emit();
    }
  }

  /** How long to show the step before step `next`: the speed's delay, or in time mode a share of
   * it in proportion to the time between the two steps. */
  private delayFor(next: number): number {
    const base = SPEED_MS[this.state.speed];
    if (this.state.timeMode !== "time") return base;
    const at = next - 1;
    const cur = elapsedOf(this.kf.steps[at - 1]);
    const nxt = elapsedOf(this.kf.steps[at]);
    const total = this.kf.total_elapsed_s;
    if (cur === null || nxt === null || !total) return base;
    const share = (nxt - cur) / total;
    return Math.max(base * TIME_MODE.minFactor, Math.min(base * TIME_MODE.maxFactor, base * this.total * share));
  }

  private tick(first: boolean): void {
    if (!this.state.playing) return;
    if (this.state.index >= this.total) {
      this.atEnd();
      return;
    }
    const next = this.state.index + 1;
    const wait = first && this.state.index === 0 ? FIRST_STEP_DELAY_MS : this.delayFor(next);
    this.timer = window.setTimeout(() => this.advance(next), wait);
  }

  /** On the last step: stop, or with loop on, show it for the speed's time like any other step and go round. */
  private atEnd(): void {
    if (!this.state.loop) {
      this.pause();
      return;
    }
    this.timer = window.setTimeout(() => this.loopAgain(), SPEED_MS[this.state.speed]);
  }

  /** Back to the empty map, and the first step again after the rest (unless loop was turned off meanwhile).
   * The rest is the whole wait: step 1 plays as soon as it ends. */
  private loopAgain(): void {
    if (!this.state.playing) return;
    if (!this.state.loop) {
      this.pause();
      return;
    }
    this.goTo(0);
    this.timer = window.setTimeout(() => this.advance(1), LOOP_RESTART_MS);
  }

  private advance(next: number): void {
    if (!this.state.playing) return;
    this.goTo(next, true);
    if (this.state.pauseEach) {
      this.pause();
      return;
    }
    this.tick(false);
  }

  /** Slider position (0..1) for step i under the current time mode. */
  position(i: number): number {
    if (this.total === 0) return 0;
    const total = this.kf.total_elapsed_s;
    if (this.state.timeMode === "time" && total) {
      const s = this.kf.steps[i - 1];
      const e = elapsedOf(s);
      if (e !== null) return e / total;
      if (s?.card.time_unknown) return 1;
    }
    return this.total === 1 ? 1 : (i - 1) / (this.total - 1);
  }

  /** Nearest step for a slider position. */
  stepAt(pos: number): number {
    let best = 1;
    let bestD = Infinity;
    for (let i = 1; i <= this.total; i++) {
      const d = Math.abs(this.position(i) - pos);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }
}
