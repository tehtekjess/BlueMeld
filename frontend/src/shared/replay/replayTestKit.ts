// Test helpers for the replay players: a stand-in for the network map that records what it is asked to
// draw, and keyframe documents derived from the recorded replays.
//
//   vi.mock("../map/NetworkCanvas", async () => ({ NetworkCanvas: (await import("./replayTestKit")).FakeCanvas }));
//   const canvas = FakeCanvas.last();
//   expect(canvas.called("zoomBy")).toEqual([[1.3]]);
import { afterEach, beforeEach, vi } from "vitest";
import type { NetworkCanvas } from "../map/NetworkCanvas";
import type { Keyframes } from "../types";
import workspaceReplay from "../../test/fixtures/api/workspace-replay.json";

/** One call the code under test made to the map. */
export interface CanvasCall {
  method: string;
  args: unknown[];
}

/** The map as a boundary: every drawing call is recorded, and edge animations resolve at once
 * unless `hold` is set, when they wait for `release()`. */
export class FakeCanvas {
  static readonly instances: FakeCanvas[] = [];
  readonly calls: CanvasCall[] = [];
  readonly options: unknown;
  hold = false;
  private readonly held: (() => void)[] = [];

  constructor(_container?: HTMLElement, options?: unknown) {
    this.options = options;
    FakeCanvas.instances.push(this);
  }

  /** The canvas made last (the player's). */
  static last(): FakeCanvas {
    const canvas = FakeCanvas.instances.at(-1);
    if (!canvas) throw new Error("No canvas was made");
    return canvas;
  }

  /** This fake where the code wants a NetworkCanvas. */
  asCanvas(): NetworkCanvas {
    return this as unknown as NetworkCanvas;
  }

  /** The arguments of each call to `method`, in order. */
  called(method: string): unknown[][] {
    return this.calls.filter((c) => c.method === method).map((c) => c.args);
  }

  /** The arguments of the last call to `method`. */
  lastCall(method: string): unknown[] | undefined {
    return this.called(method).at(-1);
  }

  /** Forget the calls so far. */
  reset(): void {
    this.calls.length = 0;
  }

  /** Let the held edge animations land. */
  release(): void {
    for (const land of this.held.splice(0)) land();
  }

  private record(method: string, args: unknown[]): void {
    this.calls.push({ method, args });
  }

  setData(...args: unknown[]): void {
    this.record("setData", args);
  }

  showLiveEdges(...args: unknown[]): void {
    this.record("showLiveEdges", args);
  }

  fit(...args: unknown[]): void {
    this.record("fit", args);
  }

  highlight(ids: Iterable<string>): void {
    this.record("highlight", [[...ids].sort()]);
  }

  setStates(...args: unknown[]): void {
    this.record("setStates", args);
  }

  clearTrails(): void {
    this.record("clearTrails", []);
  }

  addTrail(...args: unknown[]): void {
    this.record("addTrail", args);
  }

  pulse(...args: unknown[]): void {
    this.record("pulse", args);
  }

  zoomBy(...args: unknown[]): void {
    this.record("zoomBy", args);
  }

  destroy(): void {
    this.record("destroy", []);
  }

  animateEdge(...args: unknown[]): Promise<void> {
    this.record("animateEdge", args);
    if (!this.hold) return Promise.resolve();
    return new Promise((land) => this.held.push(land));
  }
}

/** A fresh copy of the recorded workspace replay (15 steps, first contact at step 1, a draft). */
export function workspaceKeyframes(): Keyframes {
  return structuredClone(workspaceReplay) as unknown as Keyframes;
}

/** The recorded replay cut to as many steps as `elapsed` has, each step at that many seconds from the
 * start (null: unknown), covering `total` seconds. */
export function timedKeyframes(elapsed: (number | null)[], total: number | null): Keyframes {
  const kf = workspaceKeyframes();
  kf.steps = kf.steps.slice(0, elapsed.length).map((s, i) => ({ ...s, elapsed_s: elapsed[i] ?? null }));
  kf.total_elapsed_s = total;
  return kf;
}

/** After each test, remove the window listeners added during it: the standalone player never removes its
 * keyboard listener, and an earlier test's player must not answer a later test's keys. */
export function removeWindowListenersAfterEach(): void {
  const added: [string, EventListenerOrEventListenerObject][] = [];
  beforeEach(() => {
    const add = window.addEventListener.bind(window);
    vi.spyOn(window, "addEventListener").mockImplementation((type, listener, options) => {
      added.push([type, listener]);
      add(type, listener, options);
    });
  });
  afterEach(() => {
    for (const [type, listener] of added.splice(0)) window.removeEventListener(type, listener);
  });
}

/** Let pending promise callbacks (an edge animation landing) run. */
export function settle(): Promise<void> {
  return new Promise((done) => setTimeout(done, 0));
}
