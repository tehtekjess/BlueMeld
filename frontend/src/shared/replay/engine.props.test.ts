// Property tests of the replay engine on generated keyframe documents shaped like the backend's (see
// backend/tests/test_props_keyframes.py for the other half of the contract): timed steps first with a clock
// that only moves forward, then the steps of unknown time. The seed is fixed so every run checks the same cases.
import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Animation, Keyframes, NodeState, Step } from "../types";
import { ReplayEngine, SPEED_MS, type Speed } from "./engine";
import { FakeCanvas, settle, workspaceKeyframes } from "./replayTestKit";

const RUNS = { seed: 20261003, numRuns: 150 };
// The async properties await every animation of 150 cases: about 2-5 s alone, past vitest's 5 s
// default when the coverage run instruments the code and every worker is busy.
const ASYNC_PROPERTY_TIMEOUT_MS = 30_000;
const NODES = ["sys_a", "sys_b", "sys_c", "sys_d"];
const SPEEDS: Speed[] = ["slow", "normal", "fast"];
const FIRST_STEP_MS = 150;
const LOOP_REST_MS = 700;
/** In time mode a step waits between these multiples of the speed's time. */
const TIME_MODE_FACTORS = { min: 0.4, max: 6 };

// ---- generated keyframe documents ---------------------------------------------------------

const node = fc.constantFrom(...NODES);
const edge = fc
  .tuple(node, node, fc.constantFrom("inbound", "lateral", "outbound", "first_contact"))
  .filter(([from, to]) => from !== to)
  .map(([from, to, style]): Animation => ({ type: "edge", from, to, style, event: "evt" }));
const pulse = fc
  .tuple(node, fc.constantFrom("execution", "affected"))
  .map(([n, style]): Animation => ({ type: "pulse", node: n, style, event: "evt" }));
const states = fc.dictionary(node, fc.constantFrom<NodeState>("touched", "compromised", "contained"));

interface Shape {
  timed: number[];
  untimed: number;
  tail: number;
  animations: Animation[][];
  states: Record<string, NodeState>[];
  firstContact: number;
}

/** A document of `timed` steps (their times from the start, sorted) and then `untimed` steps. */
function keyframesOf(shape: Shape): Keyframes {
  const base = workspaceKeyframes();
  const template = base.steps[0]!;
  const elapsed = [...[...shape.timed].sort((a, b) => a - b), ...Array<null>(shape.untimed).fill(null)];
  const steps = elapsed.map((e, i): Step => {
    const animations = shape.animations[i % shape.animations.length] ?? [];
    const fit = [...new Set(animations.flatMap((a) => [a.from, a.to, a.node].filter((n) => n !== undefined)))];
    return {
      ...template,
      index: i + 1,
      t: e === null ? null : new Date(Date.UTC(2026, 8, 21) + e * 1000).toISOString(),
      elapsed_s: e,
      events: [`evt_${i}`],
      animations,
      node_states: shape.states[i % shape.states.length] ?? {},
      camera: { fit },
      card: { ...template.card, time_unknown: e === null },
    };
  });
  const last = shape.timed.length ? Math.max(...shape.timed) + shape.tail : null;
  return {
    ...base,
    steps,
    total_elapsed_s: last,
    first_contact_step: steps.length && shape.firstContact ? 1 + (shape.firstContact % steps.length) : null,
  };
}

const documents = fc
  .record({
    timed: fc.array(fc.nat({ max: 7200 }), { maxLength: 8 }),
    untimed: fc.nat({ max: 3 }),
    tail: fc.constantFrom(0, 0, 30),
    animations: fc.array(fc.array(fc.oneof(edge, edge, pulse), { maxLength: 3 }), { minLength: 1, maxLength: 4 }),
    states: fc.array(states, { minLength: 1, maxLength: 3 }),
    firstContact: fc.nat({ max: 9 }),
  })
  .map(keyframesOf);
const nonEmpty = documents.filter((kf) => kf.steps.length > 0);

function setup(kf: Keyframes): { canvas: FakeCanvas; engine: ReplayEngine } {
  const canvas = new FakeCanvas();
  return { canvas, engine: new ReplayEngine(kf, canvas.asCanvas()) };
}

// ---- what the map shows ---------------------------------------------------------------------

interface Picture {
  trails: unknown[][];
  states: unknown;
  highlight: unknown;
  fit: unknown;
}

/** What the map shows now: the trails drawn since they were last cleared, the states, the highlighted
 * systems and where the camera points. */
function pictureOf(canvas: FakeCanvas): Picture {
  const cleared = canvas.calls.map((c) => c.method).lastIndexOf("clearTrails");
  return {
    trails: canvas.calls.slice(cleared + 1).flatMap((c) => (c.method === "addTrail" ? [c.args] : [])),
    states: canvas.lastCall("setStates")?.[0],
    highlight: canvas.lastCall("highlight")?.[0],
    fit: canvas.lastCall("fit")?.[0],
  };
}

const edgesOf = (s: Step) => s.animations.filter((a) => a.type === "edge");

/** What SPEC.md says the map shows after step `i`: earlier steps as faded trails, this step's edges
 * current, the states after it, and the camera on its systems unless "fit everything" is on. */
function expectedPicture(kf: Keyframes, i: number, fitAll: boolean): Picture {
  const s = i > 0 ? kf.steps[i - 1] : undefined;
  const involved = new Set((s?.animations ?? []).flatMap((a) => [a.from, a.to, a.node].filter((n) => n)));
  return {
    trails: [
      ...kf.steps.slice(0, Math.max(0, i - 1)).flatMap((e) => edgesOf(e).map((a) => [a.from, a.to, a.style])),
      ...(s ? edgesOf(s).map((a) => [a.from, a.to, a.style, true]) : []),
    ],
    states: s?.node_states ?? {},
    highlight: [...involved].sort(),
    fit: fitAll || !s ? null : s.camera.fit,
  };
}

// ---- moving through the steps by hand ----------------------------------------------------------

type Move =
  | { kind: "goTo"; to: number; animate: boolean }
  | { kind: "forward" | "back" | "home" | "end" | "firstContact" | "release" | "settle" }
  | { kind: "fitAll" | "hold"; on: boolean };

const moves = fc.array(
  fc.oneof(
    fc.record({ kind: fc.constant("goTo" as const), to: fc.integer({ min: -2, max: 14 }), animate: fc.boolean() }),
    fc.record({
      kind: fc.constantFrom("forward" as const, "back" as const, "home" as const, "end" as const),
    }),
    fc.record({ kind: fc.constantFrom("firstContact" as const, "release" as const, "settle" as const) }),
    fc.record({ kind: fc.constantFrom("fitAll" as const, "hold" as const), on: fc.boolean() }),
  ),
  { maxLength: 12 },
);

async function apply(engine: ReplayEngine, canvas: FakeCanvas, m: Move): Promise<void> {
  if (m.kind === "goTo") engine.goTo(m.to, m.animate);
  else if (m.kind === "fitAll") engine.set({ fitAll: m.on });
  else if (m.kind === "hold") canvas.hold = m.on;
  else if (m.kind === "release") canvas.release();
  else if (m.kind === "settle") await settle();
  else if (m.kind === "firstContact") engine.jumpToFirstContact();
  else engine[m.kind]();
}

describe("replay engine properties: moving by hand", { timeout: ASYNC_PROPERTY_TIMEOUT_MS }, () => {
  it("shows the steps of a jump and of stepping there one at a time the same way", async () => {
    await fc.assert(
      fc.asyncProperty(documents, fc.nat({ max: 12 }), async (kf, to) => {
        const target = Math.min(to, kf.steps.length);
        const jumped = setup(kf);
        const stepped = setup(kf);

        jumped.engine.goTo(target);
        for (let i = 0; i < target; i++) stepped.engine.forward();
        await settle();

        expect(pictureOf(stepped.canvas)).toEqual(pictureOf(jumped.canvas));
        expect(pictureOf(jumped.canvas)).toEqual(expectedPicture(kf, target, false));
      }),
      RUNS,
    );
  });

  it("shows a step the same however it was reached, once the animations land", async () => {
    await fc.assert(
      fc.asyncProperty(documents, moves, async (kf, path) => {
        const { canvas, engine } = setup(kf);

        for (const m of path) {
          await apply(engine, canvas, m);
          expect(engine.state.index).toBeGreaterThanOrEqual(0);
          expect(engine.state.index).toBeLessThanOrEqual(kf.steps.length);
        }
        canvas.hold = false;
        canvas.release();
        await settle();

        expect(pictureOf(canvas)).toEqual(expectedPicture(kf, engine.state.index, engine.state.fitAll));
        expect(engine.step).toBe(engine.state.index > 0 ? kf.steps[engine.state.index - 1] : null);
      }),
      RUNS,
    );
  });

  it("comes back to the same picture after a step forward and a step back", async () => {
    await fc.assert(
      fc.asyncProperty(documents, fc.nat({ max: 12 }), async (kf, at) => {
        const i = Math.min(at, Math.max(0, kf.steps.length - 1));
        const { canvas, engine } = setup(kf);
        engine.goTo(i);
        await settle();
        const before = pictureOf(canvas);

        engine.forward();
        engine.back();
        await settle();

        expect(pictureOf(canvas)).toEqual(before);
      }),
      RUNS,
    );
  });
});

// ---- the slider ---------------------------------------------------------------------------

describe("replay engine properties: the slider", () => {
  it("places the steps evenly by event, and finds each step at its own place", () => {
    fc.assert(
      fc.property(nonEmpty, (kf) => {
        const { engine } = setup(kf);
        const n = kf.steps.length;
        const at = kf.steps.map((_, i) => engine.position(i + 1));

        expect(at[0]).toBe(n === 1 ? 1 : 0);
        expect(at[n - 1]).toBe(1);
        expect(at.every((p, i) => i === 0 || p > at[i - 1]!)).toBe(true);
        expect(at.map((p) => engine.stepAt(p))).toEqual(kf.steps.map((_, i) => i + 1));
      }),
      RUNS,
    );
  });

  it("places the steps by time in order, with the steps of unknown time at the end", () => {
    fc.assert(
      fc.property(nonEmpty, (kf) => {
        const { engine } = setup(kf);
        engine.set({ timeMode: "time" });
        const at = kf.steps.map((_, i) => engine.position(i + 1));

        expect(at.every((p) => p >= 0 && p <= 1)).toBe(true);
        expect(at.every((p, i) => i === 0 || p >= at[i - 1]!)).toBe(true);
        expect(kf.steps.every((s, i) => !s.card.time_unknown || !kf.total_elapsed_s || at[i] === 1)).toBe(true);
        expect(at.map((p) => at[engine.stepAt(p) - 1])).toEqual(at);
      }),
      RUNS,
    );
  });

  it("picks the nearest step for any slider position", () => {
    fc.assert(
      fc.property(nonEmpty, fc.double({ min: 0, max: 1, noNaN: true }), fc.boolean(), (kf, pos, byTime) => {
        const { engine } = setup(kf);
        engine.set({ timeMode: byTime ? "time" : "event" });
        const distance = (i: number) => Math.abs(engine.position(i) - pos);

        const picked = engine.stepAt(pos);

        expect(picked).toBeGreaterThanOrEqual(1);
        expect(picked).toBeLessThanOrEqual(kf.steps.length);
        expect(kf.steps.every((_, i) => distance(picked) <= distance(i + 1))).toBe(true);
      }),
      RUNS,
    );
  });
});

// ---- playing ------------------------------------------------------------------------------

/** Each change of the shown step while the engine runs: when (fake time) and which step. */
function recordSteps(engine: ReplayEngine): { at: number; index: number }[] {
  const seen: { at: number; index: number }[] = [];
  let last = engine.state.index;
  engine.subscribe((s) => {
    if (s.index !== last) seen.push({ at: Date.now(), index: s.index });
    last = s.index;
  });
  return seen;
}

/** Whether the replay has gone from its last step `n` to the empty map and on to step 1. */
const wentRound = (seen: { index: number }[], n: number) =>
  seen.some((s, i) => s.index === 1 && seen[i - 1]?.index === 0 && seen[i - 2]?.index === n);

/** How long each step showed before the next one: the time between successive changes. */
const waits = (seen: { at: number }[], from: number) => seen.map((s, i) => s.at - (i ? seen[i - 1]!.at : from));

type Control =
  | { kind: "play" | "pause" | "toggle" | "stepForward" | "stepBack" | "home" | "end" | "firstContact" }
  | { kind: "scrub"; to: number }
  | { kind: "loop" | "pauseEach" | "byTime"; on: boolean }
  | { kind: "speed"; speed: Speed }
  | { kind: "wait"; ms: number };

const controls = fc.array(
  fc.oneof(
    fc.record({ kind: fc.constant("play" as const) }),
    fc.record({
      kind: fc.constantFrom(
        "pause" as const,
        "toggle" as const,
        "stepForward" as const,
        "stepBack" as const,
        "home" as const,
        "end" as const,
        "firstContact" as const,
      ),
    }),
    fc.record({ kind: fc.constant("scrub" as const), to: fc.integer({ min: 0, max: 12 }) }),
    fc.record({ kind: fc.constantFrom("loop" as const, "pauseEach" as const, "byTime" as const), on: fc.boolean() }),
    fc.record({ kind: fc.constant("speed" as const), speed: fc.constantFrom(...SPEEDS) }),
    fc.record({ kind: fc.constant("wait" as const), ms: fc.nat({ max: 30000 }) }),
  ),
  { maxLength: 20 },
);

/** An engine on `kf`, with no timer left over from an earlier run of the property. */
function freshEngine(kf: Keyframes): { canvas: FakeCanvas; engine: ReplayEngine } {
  vi.clearAllTimers();
  return setup(kf);
}

/** What a button or key does that pauses first: step forward, step back, or drag the slider. */
function pauseAnd(engine: ReplayEngine, c: Control): boolean {
  if (c.kind !== "scrub" && c.kind !== "stepForward" && c.kind !== "stepBack") return false;
  engine.pause();
  if (c.kind === "scrub") engine.goTo(c.to);
  else if (c.kind === "stepForward") engine.forward();
  else engine.back();
  return true;
}

/** What a settings control changes: loop, pause on each step, the time mode or the speed. */
function configure(engine: ReplayEngine, c: Control): boolean {
  if (c.kind === "loop") engine.set({ loop: c.on });
  else if (c.kind === "pauseEach") engine.set({ pauseEach: c.on });
  else if (c.kind === "byTime") engine.set({ timeMode: c.on ? "time" : "event" });
  else if (c.kind === "speed") engine.set({ speed: c.speed });
  else return false;
  return true;
}

/** What the player's buttons, keys and slider do (ReplayBar, useReplay, the standalone controls). */
function control(engine: ReplayEngine, c: Control): void {
  if (c.kind === "wait") vi.advanceTimersByTime(c.ms);
  else if (pauseAnd(engine, c) || configure(engine, c)) return;
  else if (c.kind === "firstContact") engine.jumpToFirstContact();
  else if (c.kind === "play" || c.kind === "pause" || c.kind === "toggle" || c.kind === "home" || c.kind === "end")
    engine[c.kind]();
}

describe("replay engine properties: playing", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("plays every step once, in order, and stops on the last", () => {
    fc.assert(
      fc.property(nonEmpty, fc.constantFrom(...SPEEDS), fc.boolean(), (kf, speed, byTime) => {
        const { engine } = freshEngine(kf);
        engine.set({ speed, timeMode: byTime ? "time" : "event" });
        const seen = recordSteps(engine);

        engine.play();
        vi.runAllTimers();

        expect(seen.map((s) => s.index)).toEqual(kf.steps.map((_, i) => i + 1));
        expect(engine.state).toMatchObject({ index: kf.steps.length, playing: false });
        expect(vi.getTimerCount()).toBe(0);
      }),
      RUNS,
    );
  });

  it("waits the speed's time between steps by event, and between 0.4 and 6 times it by time", () => {
    fc.assert(
      fc.property(nonEmpty, fc.constantFrom(...SPEEDS), fc.boolean(), (kf, speed, byTime) => {
        const { engine } = freshEngine(kf);
        engine.set({ speed, timeMode: byTime ? "time" : "event" });
        const seen = recordSteps(engine);
        const start = Date.now();

        engine.play();
        vi.runAllTimers();

        const [first, ...rest] = waits(seen, start);
        const base = SPEED_MS[speed];
        expect(first).toBe(FIRST_STEP_MS);
        expect(rest.every((w) => (byTime ? w >= base * TIME_MODE_FACTORS.min : w === base))).toBe(true);
        expect(rest.every((w) => w <= base * TIME_MODE_FACTORS.max)).toBe(true);
      }),
      RUNS,
    );
  });

  it("with loop on, shows the last step for the step's time, then the empty map for 0.7 s, then step 1 (regression: it rested a step longer)", () => {
    fc.assert(
      fc.property(nonEmpty, fc.constantFrom(...SPEEDS), fc.nat({ max: 12 }), (kf, speed, from) => {
        const n = kf.steps.length;
        const { engine } = freshEngine(kf);
        engine.set({ speed, loop: true });
        engine.goTo(Math.min(from, n - 1));
        const seen = recordSteps(engine);
        const start = Date.now();

        engine.play();
        for (let t = 0; t < 2 * n + 4 && !wentRound(seen, n); t++) vi.advanceTimersToNextTimer();

        const last = seen.findIndex((s) => s.index === n);
        const shown = waits(seen, start);
        expect(seen.slice(last + 1, last + 3).map((s) => s.index)).toEqual([0, 1]);
        expect(shown.slice(last + 1, last + 3)).toEqual([SPEED_MS[speed], LOOP_REST_MS]);
        expect(engine.state.playing).toBe(true);
      }),
      RUNS,
    );
  });

  it("has its next step scheduled exactly while it plays, whatever the controls do (regression: a second play doubled the speed)", () => {
    fc.assert(
      fc.property(documents, controls, (kf, used) => {
        const { engine } = freshEngine(kf);

        for (const c of used) {
          control(engine, c);
          expect(vi.getTimerCount()).toBe(engine.state.playing ? 1 : 0);
          expect(engine.state.index).toBeGreaterThanOrEqual(0);
          expect(engine.state.index).toBeLessThanOrEqual(kf.steps.length);
        }
      }),
      RUNS,
    );
  });
});
