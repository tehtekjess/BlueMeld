import { describe, expect, it } from "vitest";
import { menu } from "@shared/observables/classify";
import type { Chip } from "@shared/types";
import cards from "../../../test/fixtures/api/investigation-cards.json";
import {
  buildTypeRows,
  footText,
  initialExpanded,
  isConfirmed,
  isFlagged,
  precisionOf,
  sameType,
  timestampHint,
} from "./model";

const RECT = { left: 0, right: 0, top: 0, bottom: 0 };
const chips = cards.flatMap((c) => c.chips) as unknown as Chip[];
const ipChip = chips.find((c) => c.type === "ip")!;

describe("buildTypeRows", () => {
  it("has one row per group, each its best guess, numbered from 1", () => {
    const rows = buildTypeRows(menu("203.0.113.44"), new Set());

    expect(rows.map((r) => r.num)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(rows.every((r) => r.head)).toBe(true);
    expect(rows[0]!.item).toMatchObject({ type: "ip", subtype: "ipv4" });
  });

  it("lists an open group's subtypes under its head, and numbers only the first nine rows", () => {
    const groups = menu("203.0.113.44");
    const address = groups.find((g) => g.key === "address")!;

    const rows = buildTypeRows(groups, new Set(["address"]));

    expect(rows).toHaveLength(9 + address.items.length - 1);
    expect(rows.slice(1, address.items.length).every((r) => !r.head && r.group.key === "address")).toBe(true);
    expect(rows[1]!.key).toBe(`address:${address.items[1]!.type}.${address.items[1]!.subtype}`);
    expect(rows[8]!.num).toBe(9);
    expect(rows[9]!.num).toBeUndefined();
  });

  it("skips a group with no types", () => {
    const groups = [{ key: "empty", label: "Empty", best: 0, items: [] }, ...menu("WKS-FIN-07")];

    expect(buildTypeRows(groups, new Set()).map((r) => r.group.key)).not.toContain("empty");
  });

  it("is empty with no groups", () => {
    expect(buildTypeRows([], new Set())).toEqual([]);
  });
});

describe("initialExpanded", () => {
  it("opens nothing without a chip", () => {
    expect(initialExpanded({ text: "203.0.113.44", rect: RECT })).toEqual(new Set());
  });

  it("opens nothing when the chip is its group's best guess", () => {
    expect(initialExpanded({ text: ipChip.value, rect: RECT, chip: ipChip })).toEqual(new Set());
  });

  it("opens the chip's group when its subtype is not the best guess, so 'current' shows", () => {
    const asCidr: Chip = { ...ipChip, subtype: "cidr" };

    expect(initialExpanded({ text: ipChip.value, rect: RECT, chip: asCidr })).toEqual(new Set(["address"]));
  });

  it("opens nothing for a chip whose type no group offers", () => {
    const unknown: Chip = { ...ipChip, type: "x_unknown", subtype: "custom" };

    expect(initialExpanded({ text: ipChip.value, rect: RECT, chip: unknown })).toEqual(new Set());
  });
});

describe("timestampHint", () => {
  it.each([
    ["2026-09-21T13:58:40Z", "2026-09-21 13:58:40Z"],
    ["2026-09-21T13:58:40.250Z", "2026-09-21 13:58:40Z"],
    ["2026-09-21T15:58:40+02:00", "2026-09-21 13:58:40Z"],
  ])("shows %s as %s", (iso, shown) => {
    expect(timestampHint(iso)).toBe(shown);
  });
});

describe("precisionOf", () => {
  it.each([
    ["2026-09-21", "day"],
    [" 2026-09-21 ", "day"],
    ["2026-09-21 08:14", "second"],
    ["1700000000", "second"],
    ["2026-9-21", "second"],
  ])("reads %j to the %s", (text, precision) => {
    expect(precisionOf(text)).toBe(precision);
  });
});

describe("footText", () => {
  it.each([
    [{ busy: true, sub: "system" as const, intelDecided: false }, "Saving…"],
    [{ busy: false, sub: "other" as const, intelDecided: false }, "Esc back"],
    [{ busy: false, sub: null, intelDecided: false }, "↵ accept · 1–9 pick · → subtypes · I IOC · Esc cancel"],
    [{ busy: false, sub: null, intelDecided: true }, "↵ accept · 1–9 pick · → subtypes · Esc cancel"],
  ])("says what the keys do: %j", (state, text) => {
    expect(footText(state)).toBe(text);
  });
});

describe("chip rules", () => {
  it.each([
    [{ confirmed: true, observable_id: "obs_1" }, true],
    [{ confirmed: true, observable_id: null }, false],
    [{ confirmed: false, observable_id: "obs_1" }, false],
  ])("a chip %j is confirmed: %s", (o, confirmed) => {
    expect(isConfirmed({ ...ipChip, ...o })).toBe(confirmed);
  });

  it("no chip is not confirmed", () => {
    expect(isConfirmed(null)).toBe(false);
  });

  it.each([
    [{ type: "ip", subtype: "ipv4" }, true],
    [{ type: "ip", subtype: "cidr" }, false],
    [{ type: "host", subtype: "ipv4" }, false],
  ])("ip/ipv4 and %j name the same type: %s", (other, same) => {
    expect(sameType({ type: "ip", subtype: "ipv4" }, other)).toBe(same);
  });

  it.each([
    ["yes", true],
    ["candidate", true],
    ["no", false],
    ["unassessed", false],
    [null, false],
  ] as const)("IOC state %s counts as flagged: %s", (ioc, flagged) => {
    expect(isFlagged(ioc)).toBe(flagged);
  });
});
