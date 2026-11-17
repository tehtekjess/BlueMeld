// Property tests of parseTimestamp, the tag menu's "Make event at this time": times generated in every form it
// reads, parsed in several process time zones, must come back as the instant they name, in UTC; a date or time
// the calendar doesn't have must come back as no time. The seed is fixed so every run checks the same cases.
import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseTimestamp } from "./selection";

const RUNS = { seed: 20261003, numRuns: 300 };
const MINUTE_MS = 60_000;
const MAX_OFFSET_MINUTES = 23 * 60 + 59;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const LONG_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September"];
/** Process time zones far from UTC on both sides, one with a 45-minute offset, and UTC itself. */
const ZONES = ["America/Chicago", "Asia/Kolkata", "Pacific/Chatham", "UTC"] as const;
const NOW = new Date("2026-10-03T12:00:00Z").getTime();

const pad = (n: number, width = 2): string => String(n).padStart(width, "0");

/** Whole-second instants from 1900 to 2100. */
const instants = fc
  .integer({ min: Date.UTC(1900, 0, 2), max: Date.UTC(2100, 11, 30) })
  .map((ms) => Math.floor(ms / 1000) * 1000);

/** The wall clock `offset` minutes east of UTC at instant `at`, as UTC fields of a Date. */
const wallClock = (at: number, offset: number): Date => new Date(at + offset * MINUTE_MS);

function offsetText(minutes: number, style: "+hh:mm" | "+hhmm" | "+hh"): string {
  const sign = minutes < 0 ? "-" : "+";
  const hh = pad(Math.floor(Math.abs(minutes) / 60));
  const mm = pad(Math.abs(minutes) % 60);
  return { "+hh:mm": `${sign}${hh}:${mm}`, "+hhmm": `${sign}${hh}${mm}`, "+hh": `${sign}${hh}` }[style];
}

/** The offset a zone form writes, in minutes: whole hours for "+hh", none for "Z", "UTC" or no zone. */
function zoneOffset(zone: string, minutes: number): number {
  if (zone === "+hh") return Math.trunc(minutes / 60) * 60;
  return zone.startsWith("+") ? minutes : 0;
}

interface IsoCase {
  text: string;
  expected: string;
}

/** An ISO 8601 / RFC 3339 time in any form the menu reads, and the instant it names. */
const isoTimes = fc
  .record({
    at: instants,
    seconds: fc.boolean(),
    fraction: fc.option(fc.stringMatching(/^[.,][0-9]{1,9}$/), { nil: undefined }),
    sep: fc.constantFrom("-", "/"),
    t: fc.constantFrom("T", "t", " "),
    gap: fc.constantFrom("", " "),
    zone: fc.constantFrom("", "Z", "z", "UTC", "+hh:mm", "+hhmm", "+hh"),
    minutes: fc.integer({ min: -MAX_OFFSET_MINUTES, max: MAX_OFFSET_MINUTES }),
  })
  .map(({ at, seconds, fraction, sep, t, gap, zone, minutes }): IsoCase => {
    const offset = zoneOffset(zone, minutes);
    const instant = seconds ? at : Math.floor(at / MINUTE_MS) * MINUTE_MS;
    const ms = seconds && fraction ? Number(fraction.slice(1, 4).padEnd(3, "0")) : 0;
    const w = wallClock(instant, offset);
    const date = `${pad(w.getUTCFullYear(), 4)}${sep}${pad(w.getUTCMonth() + 1)}${sep}${pad(w.getUTCDate())}`;
    const clock =
      `${pad(w.getUTCHours())}:${pad(w.getUTCMinutes())}` +
      (seconds ? `:${pad(w.getUTCSeconds())}${fraction ?? ""}` : "");
    const zoneText = zone.startsWith("+") ? offsetText(offset, zone as "+hh:mm" | "+hhmm" | "+hh") : zone;
    return { text: `${date}${t}${clock}${zone ? gap + zoneText : ""}`, expected: new Date(instant + ms).toISOString() };
  });

const MAX_DAY = 31;
/** The last day of a month (1-12). */
const lastDay = (year: number, month: number): number => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** A month shorter than 31 days, and a day past its end. */
const pastMonthEnd = fc
  .record({ year: fc.integer({ min: 1900, max: 2100 }), month: fc.integer({ min: 1, max: 12 }) })
  .filter(({ year, month }) => lastDay(year, month) < MAX_DAY)
  .chain(({ year, month }) =>
    fc.integer({ min: lastDay(year, month) + 1, max: MAX_DAY }).map((day) => ({ year, month, day })),
  );

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe.each(ZONES)("parseTimestamp in the time zone %s", (zone) => {
  beforeEach(() => {
    vi.stubEnv("TZ", zone);
  });

  it("reads an ISO time as the instant it names", () => {
    fc.assert(
      fc.property(isoTimes, ({ text, expected }) => {
        expect(parseTimestamp(text)).toBe(expected);
      }),
      RUNS,
    );
  });

  it("reads a date alone as midnight UTC", () => {
    fc.assert(
      fc.property(instants, (at) => {
        const day = new Date(at).toISOString().slice(0, "yyyy-mm-dd".length);

        expect(parseTimestamp(day)).toBe(`${day}T00:00:00.000Z`);
      }),
      RUNS,
    );
  });

  it("reads a syslog time in this year, in UTC", () => {
    fc.assert(
      fc.property(fc.integer({ min: Date.UTC(2026, 0, 1), max: Date.UTC(2026, 11, 31, 23, 59, 59) }), (ms) => {
        const at = new Date(Math.floor(ms / 1000) * 1000);
        const text = `${MONTHS[at.getUTCMonth()] ?? ""} ${String(at.getUTCDate()).padStart(2, " ")} ${at.toISOString().slice(11, 19)}`;

        expect(parseTimestamp(text)).toBe(at.toISOString());
      }),
      RUNS,
    );
  });

  it("reads a time the browser parses, naming no zone, as UTC", () => {
    fc.assert(
      fc.property(
        instants.filter((at) => new Date(at).getUTCMonth() < LONG_MONTHS.length),
        (at) => {
          const d = new Date(at);
          const text = `${LONG_MONTHS[d.getUTCMonth()] ?? ""} ${d.getUTCDate()}, ${d.getUTCFullYear()} ${d.toISOString().slice(11, 19)}`;

          expect(parseTimestamp(text)).toBe(d.toISOString());
          expect(parseTimestamp(`${text} GMT`)).toBe(d.toISOString());
        },
      ),
      RUNS,
    );
  });

  it("finds no time on a day past the end of its month", () => {
    fc.assert(
      fc.property(pastMonthEnd, ({ year, month, day }) => {
        const date = `${year}-${pad(month)}-${pad(day)}`;

        expect([parseTimestamp(date), parseTimestamp(`${date}T10:00:00Z`), parseTimestamp(`${date} 10:00`)]).toEqual([
          null,
          null,
          null,
        ]);
      }),
      RUNS,
    );
  });

  it("finds no time at an hour, minute or second the clock doesn't have", () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.tuple(fc.integer({ min: 24, max: 99 }), fc.constant(0), fc.constant(0)),
          fc.tuple(fc.constant(10), fc.integer({ min: 60, max: 99 }), fc.constant(0)),
          fc.tuple(fc.constant(10), fc.constant(0), fc.integer({ min: 60, max: 99 })),
        ),
        ([h, m, s]) => {
          const clock = `${pad(h)}:${pad(m)}:${pad(s)}`;

          expect([parseTimestamp(`2026-03-14T${clock}Z`), parseTimestamp(`Mar 14 ${clock}`)]).toEqual([null, null]);
        },
      ),
      RUNS,
    );
  });
});

describe("parseTimestamp regressions", () => {
  it("reads a time naming no zone as UTC whatever the browser's zone (regression: read as local time)", () => {
    vi.stubEnv("TZ", "America/Chicago");

    expect(parseTimestamp("2026/03/14 08:14:05")).toBe("2026-03-14T08:14:05.000Z");
    expect(parseTimestamp("March 14, 2026 08:14:05")).toBe("2026-03-14T08:14:05.000Z");
  });

  it.each([
    ["2026-02-30"],
    ["2026-02-30T08:14:00Z"],
    ["Feb 30 08:14:05"],
    ["2026-03-14T24:00:00Z"],
    ["2026-04-31 10:00"],
  ])(
    "finds no time in %j, which the calendar doesn't have (regression: rolled over into the next month or day)",
    (text) => {
      expect(parseTimestamp(text)).toBeNull();
    },
  );

  it("reads a comma before the fraction of a second, as ISO 8601 allows (regression: no time)", () => {
    expect(parseTimestamp("2026-03-14T08:14:05,250Z")).toBe("2026-03-14T08:14:05.250Z");
  });
});
