// Property tests of the relative and elapsed times in format.ts, with times generated around each unit's
// boundaries. The seed is fixed so every run checks the same cases.
import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ago, elapsed, fmtTime } from "./format";

const RUNS = { seed: 20261003, numRuns: 500 };
const NOW = new Date("2026-10-01T12:00:00Z").getTime();
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const JUST_NOW = 45 * SECOND;
const TWO_WEEKS = 14 * DAY;
const TEN_YEARS = 3653 * DAY;
const UNIT_MS: Record<string, number> = { m: MINUTE, h: HOUR, d: DAY };
const UNIT_RANK: Record<string, number> = { m: 1, h: 2, d: 3 };
/** More than any amount `ago` shows in one unit, so a unit's rank outweighs its amount. */
const RANK_STEP = 1000;

/** The time `ms` before now, as the API writes it. */
const before = (ms: number): string => new Date(NOW - ms).toISOString();

/** Where an `ago` text sorts by recency: "just now" first, then minutes, hours and days, each by amount. */
function orderOf(text: string): number {
  const m = /^(\d+)([mhd]) ago$/.exec(text);
  return m ? UNIT_RANK[m[2]!]! * RANK_STEP + Number(m[1]) : 0;
}

/** An `elapsed` text as the shortest and longest time it can stand for, in seconds. */
function spanOf(text: string): [number, number] {
  const m = /^T\+(\d+)([dhm]) (\d+)([hms])$/.exec(text)!;
  const unit = { d: 86_400, h: 3600, m: 60, s: 1 } as const;
  const low = Number(m[1]) * unit[m[2] as keyof typeof unit] + Number(m[3]) * unit[m[4] as keyof typeof unit];
  return [low, low + unit[m[4] as keyof typeof unit] - 1];
}

/** Ages within two weeks, often right at a unit's boundary. */
const recentAges = fc.oneof(
  fc.integer({ min: 0, max: TWO_WEEKS - 1 }),
  fc
    .tuple(fc.constantFrom(JUST_NOW, HOUR, DAY, TWO_WEEKS), fc.integer({ min: -SECOND, max: SECOND }))
    .map(([edge, off]) => Math.min(TWO_WEEKS - 1, Math.max(0, edge + off))),
);

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ago", () => {
  it("says just now exactly when the time is under 45 seconds ago", () => {
    fc.assert(
      fc.property(recentAges, (age) => {
        expect(ago(before(age)) === "just now").toBe(age < JUST_NOW);
      }),
      RUNS,
    );
  });

  it("never reads an older time as more recent", () => {
    fc.assert(
      fc.property(recentAges, recentAges, (a, b) => {
        const [younger, older] = a <= b ? [a, b] : [b, a];

        expect(orderOf(ago(before(younger)))).toBeLessThanOrEqual(orderOf(ago(before(older))));
      }),
      RUNS,
    );
  });

  it("shows the age to the nearest minute, hour or day", () => {
    fc.assert(
      fc.property(recentAges, (age) => {
        const m = /^(\d+)([mhd]) ago$/.exec(ago(before(age)));
        fc.pre(m !== null);
        const unit = UNIT_MS[m[2]!]!;

        expect(Math.abs(Number(m[1]) * unit - age)).toBeLessThanOrEqual(unit / 2);
      }),
      RUNS,
    );
  });

  it("shows the date and time from two weeks back", () => {
    fc.assert(
      fc.property(fc.integer({ min: TWO_WEEKS, max: TEN_YEARS }), (age) => {
        expect(ago(before(age))).toBe(fmtTime(before(age)));
      }),
      RUNS,
    );
  });

  it("reads a time under 45 seconds ahead (a fast clock) as just now", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: JUST_NOW - 1 }), (ahead) => {
        expect(ago(before(-ahead))).toBe("just now");
      }),
      RUNS,
    );
  });

  it("shows the date and time of a time 45 seconds or more ahead, never just now (regression)", () => {
    fc.assert(
      fc.property(fc.integer({ min: JUST_NOW, max: TEN_YEARS }), (ahead) => {
        expect(ago(before(-ahead))).toBe(fmtTime(before(-ahead)));
      }),
      RUNS,
    );
  });

  it("returns a timestamp it can't read as given", () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1 }).filter((s) => isNaN(new Date(s).getTime())),
        (text) => {
          expect(ago(text)).toBe(text);
        },
      ),
      RUNS,
    );
  });
});

describe("elapsed", () => {
  const seconds = fc.oneof(
    fc.integer({ min: 0, max: 400 * 86_400 }),
    fc
      .tuple(fc.constantFrom(60, 3600, 86_400), fc.integer({ min: 1, max: 30 }), fc.integer({ min: -1, max: 1 }))
      .map(([unit, n, off]) => n * unit + off),
  );

  it("shows a span that contains the time, in its two largest units", () => {
    fc.assert(
      fc.property(seconds, (s) => {
        const [low, high] = spanOf(elapsed(s));

        expect(low <= s && s <= high).toBe(true);
      }),
      RUNS,
    );
  });

  it("never goes backwards as time goes on", () => {
    fc.assert(
      fc.property(seconds, seconds, (a, b) => {
        const [earlier, later] = a <= b ? [a, b] : [b, a];

        expect(spanOf(elapsed(earlier))[0]).toBeLessThanOrEqual(spanOf(elapsed(later))[0]);
      }),
      RUNS,
    );
  });

  it("shows a fraction of a second as the whole seconds before it", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 400 * 86_400 }),
        fc.double({ min: 0, max: 0.999, noNaN: true }),
        (s, frac) => {
          expect(elapsed(s + frac)).toBe(elapsed(s));
        },
      ),
      RUNS,
    );
  });
});
