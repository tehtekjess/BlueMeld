import { afterEach, describe, expect, it, vi } from "vitest";
import teams from "../test/fixtures/api/teams.json";
import actors from "../test/fixtures/api/threat-actors.json";
import {
  actorColor,
  ago,
  avatarColor,
  bytes,
  elapsed,
  endOfUtcDay,
  fmtTime,
  fmtUtc,
  fromUtcInput,
  initials,
  plural,
  tacticLabel,
  toLocalInput,
  withArticle,
} from "./format";
import { ACTOR_NEUTRAL, ACTOR_PALETTE, AVATAR_NEUTRAL, AVATAR_PALETTE } from "./palettes";

const NOW = new Date("2026-10-01T12:00:00Z");
const before = (seconds: number) => new Date(NOW.getTime() - seconds * 1000).toISOString();

afterEach(() => {
  vi.useRealTimers();
});

describe("fmtUtc", () => {
  it.each([
    ["day", "2026-10-01"],
    ["hour", "2026-10-01 14:00Z"],
    ["minute", "2026-10-01 14:05Z"],
    ["second", "2026-10-01 14:05:09Z"],
    ["unknown", "2026-10-01 14:05:09Z"],
  ])("shows a time to the %s", (precision, shown) => {
    expect(fmtUtc("2026-10-01T14:05:09.123Z", precision)).toBe(shown);
  });

  it("shows seconds when no precision is given", () => {
    expect(fmtUtc("2026-10-01T14:05:09Z")).toBe("2026-10-01 14:05:09Z");
  });

  it.each([
    ["a time zone west of UTC that crosses midnight", "2026-10-01T23:30:00-02:00", "2026-10-02 01:30:00Z"],
    ["a time zone east of UTC that crosses midnight", "2026-10-01T01:30:00+05:30", "2026-09-30 20:00:00Z"],
    ["the last second of a year", "2026-12-31T23:59:59Z", "2026-12-31 23:59:59Z"],
  ])("converts %s to UTC", (_case, iso, shown) => {
    expect(fmtUtc(iso)).toBe(shown);
  });

  it.each([null, undefined, ""])("says the time is unknown for %j", (iso) => {
    expect(fmtUtc(iso)).toBe("time unknown");
  });

  it("reads a time stored with +00:00 and microseconds as the same instant as its Z form", () => {
    // Rows written before the API's "Z" rule hold Python's isoformat(); both are ISO 8601.
    expect(fmtUtc("2026-10-01T14:05:09.869441+00:00")).toBe(fmtUtc("2026-10-01T14:05:09.869441Z"));
    expect(fmtUtc("2026-10-01T14:05:09.869441+00:00")).toBe("2026-10-01 14:05:09Z");
  });

  it("returns an unreadable timestamp as given", () => {
    expect(fmtUtc("sometime on Tuesday")).toBe("sometime on Tuesday");
  });
});

describe("fmtTime", () => {
  it.each([null, undefined, ""])("shows a dash for %j", (iso) => {
    expect(fmtTime(iso)).toBe("—");
  });

  it("returns an unreadable timestamp as given", () => {
    expect(fmtTime("not a time")).toBe("not a time");
  });

  it("leaves out the year for a time this year", () => {
    vi.useFakeTimers({ now: NOW });

    expect(fmtTime("2026-06-15T12:00:00Z")).not.toContain("2026");
  });

  it("shows the year for a time in another year", () => {
    vi.useFakeTimers({ now: NOW });

    expect(fmtTime("2025-06-15T12:00:00Z")).toContain("2025");
  });

  it("shows hours and minutes, and seconds only when asked", () => {
    const iso = "2026-06-15T12:34:56Z";

    expect(fmtTime(iso)).not.toMatch(/\d{2}:\d{2}:\d{2}/);
    expect(fmtTime(iso, { seconds: true })).toMatch(/\d{2}:\d{2}:56/);
  });

  it("shows only the time without the date", () => {
    vi.useFakeTimers({ now: NOW });

    expect(fmtTime("2025-06-15T12:00:00Z", { date: false })).not.toContain("2025");
    expect(fmtTime("2025-06-15T12:00:00Z", { date: false })).toMatch(/^\d{2}:\d{2}/);
  });
});

describe("ago", () => {
  it.each([
    [0, "just now"],
    [44, "just now"],
    [45, "1m ago"],
    [89, "1m ago"],
    [90, "2m ago"],
    [3599, "60m ago"],
    [3600, "1h ago"],
    [86_399, "24h ago"],
    [86_400, "1d ago"],
    [14 * 86_400 - 1, "14d ago"],
  ])("reads %i seconds ago as %s", (seconds, shown) => {
    vi.useFakeTimers({ now: NOW });

    expect(ago(before(seconds))).toBe(shown);
  });

  it("shows the date and time from two weeks back", () => {
    vi.useFakeTimers({ now: NOW });
    const iso = before(14 * 86_400);

    expect(ago(iso)).toBe(fmtTime(iso));
  });

  it("reads a time stored with +00:00 as the same moment as its Z form", () => {
    vi.useFakeTimers({ now: NOW });

    expect(ago("2026-10-01T09:00:00.123456+00:00")).toBe("3h ago");
    expect(fmtTime("2026-10-01T09:00:00.123456+00:00")).toBe(fmtTime("2026-10-01T09:00:00.123456Z"));
  });

  it("reads a time slightly in the future (a fast clock) as just now", () => {
    vi.useFakeTimers({ now: NOW });

    expect(ago(before(-30))).toBe("just now");
  });

  it.each([null, undefined, ""])("shows a dash for %j", (iso) => {
    expect(ago(iso)).toBe("—");
  });
});

describe("elapsed", () => {
  it.each([
    [0, "T+0m 0s"],
    [59, "T+0m 59s"],
    [60, "T+1m 0s"],
    [3599, "T+59m 59s"],
    [3600, "T+1h 0m"],
    [3600 * 3 + 60 * 42 + 7, "T+3h 42m"],
    [86_399, "T+23h 59m"],
    [86_400, "T+1d 0h"],
    [2 * 86_400 + 3 * 3600 + 59, "T+2d 3h"],
  ])("shows %i seconds as %s", (seconds, shown) => {
    expect(elapsed(seconds)).toBe(shown);
  });

  it.each([null, undefined])("shows nothing for %j", (seconds) => {
    expect(elapsed(seconds)).toBe("");
  });
});

describe("bytes", () => {
  it.each([
    [0, "0 B"],
    [1, "1 B"],
    [1023, "1023 B"],
    [1024, "1.0 KB"],
    [1536, "1.5 KB"],
    [1024 * 1024, "1.0 MB"],
    [25 * 1024 * 1024, "25.0 MB"],
    [1024 ** 3 - 1024 * 1024, "1023.0 MB"],
    [1024 ** 3, "1.00 GB"],
    [2.25 * 1024 ** 3, "2.25 GB"],
  ])("shows %i bytes as %s", (n, shown) => {
    expect(bytes(n)).toBe(shown);
  });
});

describe("initials", () => {
  it.each([
    ["Ada Lovelace", "AL"],
    ["ada", "A"],
    ["  Ada   Byron  Lovelace ", "AL"],
    ["émile zola", "ÉZ"],
    ["Lee Park", "LP"],
  ])("takes %j as %s", (name, shown) => {
    expect(initials(name)).toBe(shown);
  });

  it.each([null, undefined, ""])("shows ? for %j", (name) => {
    expect(initials(name)).toBe("?");
  });

  it.each(["   ", " \t\n "])("shows ? for a name of only white space, %j (regression KD-47)", (name) => {
    expect(initials(name)).toBe("?");
  });
});

describe("avatarColor and actorColor", () => {
  it("gives the same person the same colour from the palette", () => {
    const id = teams[0]!.id;

    expect(avatarColor(id)).toBe(avatarColor(id));
    expect(AVATAR_PALETTE).toContain(avatarColor(id));
  });

  it("tells different people apart", () => {
    expect(new Set([...teams, ...actors].map((x) => avatarColor(x.id))).size).toBeGreaterThan(1);
  });

  it.each([null, undefined, ""])("gives someone without an id (%j) the neutral colour", (id) => {
    expect(avatarColor(id)).toBe(AVATAR_NEUTRAL);
  });

  it("gives a threat actor a stable colour from the actor palette", () => {
    const actor = actors.find((a) => !a.is_default)!;

    expect(actorColor(actor.id)).toBe(actorColor(actor.id));
    expect(ACTOR_PALETTE).toContain(actorColor(actor.id));
  });

  it("greys out the default actor and a missing one", () => {
    const actor = actors.find((a) => !a.is_default)!;

    expect(actorColor(actor.id, true)).toBe(ACTOR_NEUTRAL);
    expect(actorColor(null)).toBe(ACTOR_NEUTRAL);
  });
});

describe("labels and counts", () => {
  it.each([
    ["initial-access", "Initial access"],
    ["command-and-control", "Command and control"],
    ["a-new-tactic", "a-new-tactic"],
    [null, "—"],
    ["", "—"],
  ])("names the tactic %j as %s", (tactic, shown) => {
    expect(tacticLabel(tactic)).toBe(shown);
  });

  it.each([
    [0, "card", undefined, "0 cards"],
    [1, "card", undefined, "1 card"],
    [2, "card", undefined, "2 cards"],
    [-1, "card", undefined, "-1 cards"],
    [1, "child", "children", "1 child"],
    [3, "child", "children", "3 children"],
  ])("counts %i %s", (n, one, many, shown) => {
    expect(plural(n, one, many)).toBe(shown);
  });

  it.each([
    ["advisory", "an advisory"],
    ["Alert", "an Alert"],
    ["bulletin", "a bulletin"],
    ["update", "an update"],
    ["", "a "],
  ])("puts the article before %j: %j", (noun, text) => {
    expect(withArticle(noun)).toBe(text);
  });
});

describe("datetime-local inputs", () => {
  it.each([
    ["a UTC timestamp", "2026-10-01T14:05:09Z", "2026-10-01T14:05:09"],
    ["a timestamp with an offset", "2026-10-01T23:30:00-02:00", "2026-10-02T01:30:00"],
    ["single-digit parts", "2026-01-02T03:04:05Z", "2026-01-02T03:04:05"],
  ])("shows %s in UTC", (_case, iso, shown) => {
    expect(toLocalInput(iso)).toBe(shown);
  });

  it.each([null, undefined, ""])("leaves the input empty for %j", (iso) => {
    expect(toLocalInput(iso)).toBe("");
  });

  it.each([
    ["a value with seconds", "2026-10-01T14:05:09", "2026-10-01T14:05:09Z"],
    ["a value without seconds", "2026-10-01T14:05", "2026-10-01T14:05:00Z"],
  ])("reads %s as UTC", (_case, value, iso) => {
    expect(fromUtcInput(value)).toBe(iso);
  });

  it("reads an empty input as no time", () => {
    expect(fromUtcInput("")).toBeNull();
  });

  it("gives back the same instant after a round trip through the input", () => {
    const iso = "2026-10-01T23:30:00-02:00";

    expect(new Date(fromUtcInput(toLocalInput(iso))!).getTime()).toBe(new Date(iso).getTime());
  });
});

describe("endOfUtcDay", () => {
  it("is the day's last instant, so an inclusive range keeps its last second (regression W2-FA T2#13)", () => {
    const end = endOfUtcDay("2026-09-23");

    expect(end).toBe("2026-09-23T23:59:59.999999Z");
    expect(new Date(end).getTime()).toBeGreaterThan(new Date("2026-09-23T23:59:59.5Z").getTime());
    expect(new Date(end).getTime()).toBeLessThan(new Date("2026-09-24T00:00:00Z").getTime());
  });
});
