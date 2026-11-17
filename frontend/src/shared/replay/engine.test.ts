import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Keyframes } from "../types";
import { ReplayEngine, SPEED_MS, type Speed } from "./engine";
import { FakeCanvas, settle, timedKeyframes, workspaceKeyframes } from "./replayTestKit";

/** The first step starts this long after play is pressed; a loop rests this long on the empty map. */
const FIRST_STEP_MS = 150;
const LOOP_REST_MS = 700;

function setup(kf: Keyframes = workspaceKeyframes()) {
  const canvas = new FakeCanvas();
  const engine = new ReplayEngine(kf, canvas.asCanvas());
  return { kf, canvas, engine, total: kf.steps.length };
}

const empty = (): Keyframes => ({ ...workspaceKeyframes(), steps: [], first_contact_step: null });

describe("replay engine: drawing", () => {
  it("draws the map with nothing played yet", () => {
    const { kf, canvas, engine } = setup();

    expect(canvas.called("setData")).toEqual([
      [{ nodes: kf.nodes, world: kf.world, edges: kf.static_edges, subnets: kf.subnets }],
    ]);
    expect(canvas.called("showLiveEdges")).toEqual([[true]]);
    expect(canvas.lastCall("fit")).toEqual([null, false]);
    expect(canvas.lastCall("setStates")).toEqual([{}]);
    expect(engine.state.index).toBe(0);
    expect(engine.step).toBeNull();
  });

  it("draws the map in the replay's own world, so the camera frames it", () => {
    const world: Keyframes["world"] = {
      width: 4000,
      height: 2500,
      bands: [
        { band: "red", x0: 0, x1: 496 },
        { band: "grey", x0: 496, x1: 1296 },
        { band: "blue", x0: 1296, x1: 4000 },
      ],
    };

    const { canvas } = setup({ ...workspaceKeyframes(), world });

    expect(canvas.lastCall("setData")).toEqual([expect.objectContaining({ world })]);
  });

  it("jumps to a step with its states, its edges current and earlier edges as trails", () => {
    const { kf, canvas, engine } = setup();
    const [s1, , s3] = kf.steps;
    const e1 = s1!.animations[0]!;
    const e3 = s3!.animations[0]!;
    canvas.reset();

    engine.goTo(3);

    expect(canvas.called("addTrail")).toEqual([
      [e1.from, e1.to, e1.style],
      [e3.from, e3.to, e3.style, true],
    ]);
    expect(canvas.lastCall("setStates")).toEqual([s3!.node_states]);
    expect(canvas.lastCall("fit")).toEqual([s3!.camera.fit, false]);
    expect(canvas.lastCall("highlight")).toEqual([[e3.from, e3.to].sort()]);
    expect(engine.step).toBe(s3);
  });

  it("animates a step forward: the marker travels on the earlier states, then the step lands", async () => {
    const { kf, canvas, engine } = setup();
    const s1 = kf.steps[0]!;
    const edge = s1.animations[0]!;
    canvas.reset();

    engine.forward();
    expect(canvas.called("setStates")).toEqual([[{}]]);
    expect(canvas.called("animateEdge")).toEqual([[edge.from, edge.to, edge.style, 1375]]);
    await settle();

    expect(canvas.lastCall("addTrail")).toEqual([edge.from, edge.to, edge.style, true]);
    expect(canvas.lastCall("setStates")).toEqual([s1.node_states]);
    expect(canvas.lastCall("fit")).toEqual([s1.camera.fit, true]);
  });

  it.each<[Speed, number]>([
    ["slow", 1400],
    ["normal", 1375],
    ["fast", 660],
  ])("moves the marker at %s speed for %i ms (55%% of the step, at most 1.4 s)", (speed, ms) => {
    const { canvas, engine } = setup();
    engine.set({ speed });

    engine.forward();

    expect(canvas.lastCall("animateEdge")?.[3]).toBe(ms);
  });

  it("pulses a step's system when the step is played, not when it is jumped to", () => {
    const { kf, canvas, engine } = setup();
    const pulse = kf.steps[1]!.animations[0]!;
    engine.goTo(2);
    expect(canvas.called("pulse")).toEqual([]);

    engine.goTo(1);
    engine.forward();

    expect(canvas.called("pulse")).toEqual([[pulse.node, pulse.style]]);
  });

  it("drops an animation that lands after the player moved on", async () => {
    const { canvas, engine } = setup();
    canvas.hold = true;
    engine.forward();
    engine.back();
    canvas.reset();

    canvas.release();
    await settle();

    expect(canvas.calls).toEqual([]);
    expect(engine.state.index).toBe(0);
  });

  it("refits to everything when fit-all is turned on, and back to the step when off", () => {
    const { kf, canvas, engine } = setup();
    engine.goTo(2);

    engine.set({ fitAll: true });
    expect(canvas.lastCall("fit")).toEqual([null, true]);
    engine.set({ fitAll: false });

    expect(canvas.lastCall("fit")).toEqual([kf.steps[1]!.camera.fit, true]);
  });

  it("leaves the camera alone for other settings", () => {
    const { canvas, engine } = setup();
    canvas.reset();

    engine.set({ speed: "fast", loop: true });

    expect(canvas.called("fit")).toEqual([]);
    expect(engine.state).toMatchObject({ speed: "fast", loop: true });
  });
});

describe("replay engine: moving through the steps", () => {
  it.each<[string, (total: number) => number, (total: number) => number]>([
    ["below the start", () => -1, () => 0],
    ["the start", () => 0, () => 0],
    ["the first step", () => 1, () => 1],
    ["the last step", (t) => t, (t) => t],
    ["past the end", (t) => t + 1, (t) => t],
  ])("clamps a jump to %s", (_name, target, expected) => {
    const { engine, total } = setup();

    engine.goTo(target(total));

    expect(engine.state.index).toBe(expected(total));
  });

  it("does not step forward past the last step", () => {
    const { canvas, engine, total } = setup();
    engine.goTo(total);
    canvas.reset();

    engine.forward();

    expect(engine.state.index).toBe(total);
    expect(canvas.calls).toEqual([]);
  });

  it("does not step back before the start", () => {
    const { engine } = setup();

    engine.back();

    expect(engine.state.index).toBe(0);
  });

  it("Home and End jump to either end and stop playing", () => {
    const { engine, total } = setup();
    engine.play();

    engine.end();
    expect(engine.state).toMatchObject({ index: total, playing: false });
    engine.play();
    engine.home();

    expect(engine.state).toMatchObject({ index: 0, playing: false });
  });

  it("jumps to the first red-to-blue contact, animated", () => {
    const kf = { ...workspaceKeyframes(), first_contact_step: 3 };
    const { canvas, engine } = setup(kf);

    engine.jumpToFirstContact();

    expect(engine.state.index).toBe(3);
    expect(canvas.called("animateEdge")).toHaveLength(1);
  });

  it("stays put when the replay has no first contact", () => {
    const { engine } = setup({ ...workspaceKeyframes(), first_contact_step: null });
    engine.goTo(2);

    engine.jumpToFirstContact();

    expect(engine.state.index).toBe(2);
  });

  it("tells subscribers the state now and on every change, until they unsubscribe", () => {
    const { kf, engine } = setup();
    const seen: [number, string | null][] = [];
    const off = engine.subscribe((s, step) => seen.push([s.index, step?.card.title ?? null]));

    engine.goTo(1);
    off();
    engine.goTo(2);

    expect(seen).toEqual([
      [0, null],
      [1, kf.steps[0]!.card.title],
    ]);
  });
});

describe("replay engine: playing", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("shows the first step shortly after play is pressed", () => {
    const { engine } = setup();

    engine.play();
    vi.advanceTimersByTime(FIRST_STEP_MS - 1);
    expect(engine.state).toMatchObject({ index: 0, playing: true });
    vi.advanceTimersByTime(1);

    expect(engine.state.index).toBe(1);
  });

  it.each<Speed>(["slow", "normal", "fast"])("shows each step for the %s speed's time", (speed) => {
    const { engine } = setup();
    engine.set({ speed });
    engine.goTo(1);

    engine.play();
    vi.advanceTimersByTime(SPEED_MS[speed] - 1);
    expect(engine.state.index).toBe(1);
    vi.advanceTimersByTime(1);

    expect(engine.state.index).toBe(2);
  });

  it("stops on the last step", () => {
    const { engine, total } = setup();
    engine.goTo(total - 1);

    engine.play();
    vi.advanceTimersByTime(SPEED_MS.normal);

    expect(engine.state).toMatchObject({ index: total, playing: false });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("starts again from the beginning when play is pressed at the end", () => {
    const { engine, total } = setup();
    engine.goTo(total);

    engine.play();

    expect(engine.state).toMatchObject({ index: 0, playing: true });
  });

  it("with loop on, shows the last step for the step's time before starting again (regression KD-44)", () => {
    const { engine, total } = setup();
    engine.set({ loop: true });
    engine.goTo(total - 1);

    engine.play();
    vi.advanceTimersByTime(SPEED_MS.normal);
    expect(engine.state.index).toBe(total);
    vi.advanceTimersByTime(SPEED_MS.normal - 1);
    expect(engine.state.index).toBe(total);
    vi.advanceTimersByTime(1);

    expect(engine.state).toMatchObject({ index: 0, playing: true });
  });

  it("with loop on, stops on the last step if loop is turned off while it shows", () => {
    const { engine, total } = setup();
    engine.set({ loop: true });
    engine.goTo(total - 1);
    engine.play();
    vi.advanceTimersByTime(SPEED_MS.normal);

    engine.set({ loop: false });
    vi.advanceTimersByTime(SPEED_MS.normal);

    expect(engine.state).toMatchObject({ index: total, playing: false });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("with loop on, plays step 1 as soon as the empty map's rest ends (regression: it rested a step longer)", () => {
    const { engine, total } = setup();
    engine.set({ loop: true, speed: "slow" });
    engine.goTo(total - 1);
    engine.play();
    vi.advanceTimersByTime(2 * SPEED_MS.slow);
    expect(engine.state.index).toBe(0);
    vi.advanceTimersByTime(LOOP_REST_MS - 1);
    expect(engine.state.index).toBe(0);

    vi.advanceTimersByTime(1);

    expect(engine.state).toMatchObject({ index: 1, playing: true });
  });

  it("keeps one pace when play is pressed while it plays (regression: a second play doubled the speed)", () => {
    const { engine } = setup();
    engine.goTo(1);
    engine.play();

    engine.play();
    vi.advanceTimersByTime(SPEED_MS.normal);

    expect(engine.state.index).toBe(2);
    expect(vi.getTimerCount()).toBe(1);
  });

  it("with loop on, goes round again from the empty map", () => {
    const { engine, total } = setup();
    engine.set({ loop: true });
    engine.goTo(total - 1);

    engine.play();
    vi.advanceTimersByTime(3 * SPEED_MS.normal + LOOP_REST_MS);

    expect(engine.state.playing).toBe(true);
    expect(engine.state.index).toBeGreaterThan(0);
    expect(engine.state.index).toBeLessThan(3);
  });

  it("with pause on each step, stops after every step", () => {
    const { engine } = setup();
    engine.set({ pauseEach: true });

    engine.play();
    vi.advanceTimersByTime(FIRST_STEP_MS);

    expect(engine.state).toMatchObject({ index: 1, playing: false });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("pauses and plays on toggle, and a pause cancels the next step", () => {
    const { engine } = setup();
    engine.toggle();
    expect(engine.state.playing).toBe(true);

    engine.toggle();
    vi.advanceTimersByTime(SPEED_MS.slow);

    expect(engine.state).toMatchObject({ index: 0, playing: false });
  });

  it("does not play a replay with no steps", () => {
    const { engine } = setup(empty());

    engine.play();

    expect(engine.state.playing).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops playing and stops telling subscribers when destroyed", () => {
    const { engine } = setup();
    const seen: number[] = [];
    engine.subscribe((s) => seen.push(s.index));
    engine.play();

    engine.destroy();
    vi.advanceTimersByTime(SPEED_MS.slow);
    engine.goTo(3);

    expect(engine.state.playing).toBe(false);
    expect(seen).not.toContain(3);
  });

  it.each<{ name: string; elapsed: (number | null)[]; total: number | null; from: number; wait: number }>([
    { name: "in proportion to the time between the steps", elapsed: [0, 10, 300], total: 300, from: 2, wait: 7250 },
    { name: "at least 0.4 of the speed's time", elapsed: [0, 10, 300], total: 300, from: 1, wait: 1000 },
    { name: "at most 6 times the speed's time", elapsed: [0, 0, 0, 0, 0, 0, 0, 800], total: 800, from: 7, wait: 15000 },
    {
      name: "the speed's time when the next step's time is unknown",
      elapsed: [0, null, 300],
      total: 300,
      from: 1,
      wait: 2500,
    },
    {
      name: "the speed's time when this step's time is unknown",
      elapsed: [null, 10, 300],
      total: 300,
      from: 1,
      wait: 2500,
    },
    { name: "the speed's time when the replay covers no time", elapsed: [0, 0, 0], total: 0, from: 1, wait: 2500 },
  ])("in time mode, waits $name", ({ elapsed, total, from, wait }) => {
    const { engine } = setup(timedKeyframes(elapsed, total));
    engine.set({ timeMode: "time" });
    engine.goTo(from);

    engine.play();
    vi.advanceTimersByTime(wait - 1);
    expect(engine.state.index).toBe(from);
    vi.advanceTimersByTime(1);

    expect(engine.state.index).toBe(from + 1);
  });
});

describe("replay engine: the slider", () => {
  it.each<{
    name: string;
    elapsed: (number | null)[];
    total: number | null;
    timeMode: "event" | "time";
    step: number;
    at: number;
  }>([
    { name: "the first step, by event", elapsed: [0, 10, 300], total: 300, timeMode: "event", step: 1, at: 0 },
    { name: "the middle step, by event", elapsed: [0, 10, 300], total: 300, timeMode: "event", step: 2, at: 0.5 },
    { name: "the last step, by event", elapsed: [0, 10, 300], total: 300, timeMode: "event", step: 3, at: 1 },
    { name: "a step by its time", elapsed: [0, 30, 300], total: 300, timeMode: "time", step: 2, at: 0.1 },
    { name: "a step with no time, by event", elapsed: [0, null, 300], total: 300, timeMode: "time", step: 2, at: 0.5 },
    {
      name: "any step of a replay covering no time, by event",
      elapsed: [0, 0, 0],
      total: 0,
      timeMode: "time",
      step: 2,
      at: 0.5,
    },
    { name: "the only step", elapsed: [0], total: 0, timeMode: "event", step: 1, at: 1 },
  ])("places $name", ({ elapsed, total, timeMode, step, at }) => {
    const { engine } = setup(timedKeyframes(elapsed, total));

    engine.set({ timeMode });

    expect(engine.position(step)).toBeCloseTo(at);
  });

  it("places a step whose time is unknown at the end, in time mode", () => {
    const kf = timedKeyframes([0, 10, null], 300);
    kf.steps[2]!.card.time_unknown = true;
    const { engine } = setup(kf);

    engine.set({ timeMode: "time" });

    expect(engine.position(3)).toBe(1);
  });

  it("places nothing on an empty replay", () => {
    const { engine } = setup(empty());

    expect(engine.position(1)).toBe(0);
  });

  it.each<[number, "event" | "time", number]>([
    [0, "event", 1],
    [0.2, "event", 1],
    [0.25, "event", 1],
    [0.3, "event", 2],
    [0.8, "event", 3],
    [1, "event", 3],
    [0.2, "time", 2],
    [0.6, "time", 3],
  ])("picks the nearest step for slider position %f by %s", (pos, timeMode, step) => {
    const { engine } = setup(timedKeyframes([0, 10, 300], 300));
    engine.set({ timeMode });

    expect(engine.stepAt(pos)).toBe(step);
  });
});
