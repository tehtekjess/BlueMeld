import { describe, expect, it } from "vitest";
import { chartDays, dayLabel } from "./days";

describe("as-of days", () => {
  it.each([
    ["no first board: only today", null, "2026-10-02T09:00:00Z", ["2026-10-02"]],
    ["a first board today", "2026-10-02T03:24:50Z", "2026-10-02T23:59:00Z", ["2026-10-02"]],
    [
      "a first board three days ago",
      "2026-09-29T22:10:00Z",
      "2026-10-02T01:00:00Z",
      ["2026-09-29", "2026-09-30", "2026-10-01", "2026-10-02"],
    ],
    ["across a year's end", "2026-12-31T12:00:00Z", "2027-01-01T12:00:00Z", ["2026-12-31", "2027-01-01"]],
    [
      "a first board stamped after today (a clock ahead)",
      "2026-10-03T00:00:01Z",
      "2026-10-02T12:00:00Z",
      ["2026-10-03"],
    ],
  ])("lists the days with %s", (_case, first, today, expected) => {
    expect(chartDays(first, new Date(today))).toEqual(expected);
  });

  it("counts the days in UTC, whatever the time of day", () => {
    expect(chartDays("2026-09-30T23:59:59Z", new Date("2026-10-01T00:00:01Z"))).toEqual(["2026-09-30", "2026-10-01"]);
  });

  it.each([
    ["399 days back: every day to today", "2025-09-29T00:00:00Z", 399, "2026-11-01"],
    ["400 days back: still today at the end", "2025-09-28T00:00:00Z", 400, "2026-11-01"],
    ["401 days back: the last 400 days, to today", "2025-09-27T00:00:00Z", 400, "2026-11-01"],
  ])("goes back at most 400 days, %s", (_case, first, length, last) => {
    const days = chartDays(first, new Date("2026-11-01T10:00:00Z"));

    expect(days).toHaveLength(length);
    expect(days.at(-1)).toBe(last);
  });

  it("covers the last 400 days of an older workspace, not its first 400 (regression W2-FA-10: recent days were out of reach)", () => {
    const days = chartDays("2025-01-01T09:00:00Z", new Date("2026-10-03T12:00:00Z"));

    expect({ count: days.length, first: days[0], last: days.at(-1) }).toEqual({
      count: 400,
      first: "2025-08-30",
      last: "2026-10-03",
    });
  });

  it.each([
    ["2026-09-21", /21/],
    ["2026-01-01", /\b1\b/],
    ["2026-12-31", /31/],
  ])("labels %s with its own day in every time zone", (day, expected) => {
    expect(dayLabel(day)).toMatch(expected);
  });
});
