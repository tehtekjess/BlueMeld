import { describe, expect, it } from "vitest";
import type { DiffChange } from "../data";
import { editedOf, importMessage, previousOf, releasedOf, showValue, type ImportResult } from "./importLabels";

const current: DiffChange = {
  field: "role",
  release: "Jump host",
  last_import: "Workstation",
  local: "Admin box",
  locally_edited: true,
};
const older: DiffChange = { field: "role", to: "Jump host", from: "Workstation", local_edit: true };
const result = (over: Partial<ImportResult> = {}): ImportResult => ({
  created: 0,
  linked: 0,
  updated: 0,
  kept_local: 0,
  ...over,
});

describe("COP import labels", () => {
  it.each<[string, DiffChange]>([
    ["current", current],
    ["older", older],
  ])("reads the released and previous values from the %s shape", (_shape, change) => {
    expect([releasedOf(change), previousOf(change)]).toEqual(["Jump host", "Workstation"]);
  });

  it("prefers the current shape's values when both are sent", () => {
    const both: DiffChange = { ...older, release: "New role", last_import: null };

    expect([releasedOf(both), previousOf(both)]).toEqual(["New role", null]);
  });

  it.each<[string, DiffChange, boolean]>([
    ["current shape, edited", current, true],
    ["current shape, not edited", { ...current, locally_edited: false }, false],
    ["older shape, edited", older, true],
    ["older shape, not edited", { ...older, local_edit: false }, false],
    ["neither flag", { field: "role" }, false],
  ])("tells whether the team edited the field (%s)", (_case, change, edited) => {
    expect(editedOf(change)).toBe(edited);
  });

  it.each<[unknown, string]>([
    [null, "—"],
    [undefined, "—"],
    ["", "—"],
    ["Domain controller", "Domain controller"],
    [0, "0"],
    [443, "443"],
    [false, "false"],
    [true, "true"],
    [{ cidr: "10.4.1.0/24" }, '{"cidr":"10.4.1.0/24"}'],
    [["a", "b"], '["a","b"]'],
  ])("shows the value %j as %j", (value, text) => {
    expect(showValue(value)).toBe(text);
  });

  it.each<[ImportResult | null, string]>([
    [null, "Marked as imported; no system changed"],
    [result(), "Imported; nothing needed to change"],
    [result({ created: 3 }), "Imported: 3 added"],
    [result({ linked: 1 }), "Imported: 1 linked to systems you had"],
    [result({ updated: 2 }), "Imported: 2 fields updated"],
    [result({ kept_local: 1 }), "Imported: 1 local edit kept"],
    [result({ kept_local: 2 }), "Imported: 2 local edits kept"],
    [
      result({ created: 3, linked: 1, updated: 2, kept_local: 2 }),
      "Imported: 3 added, 1 linked to systems you had, 2 fields updated, 2 local edits kept",
    ],
  ])("says what an import of %j did: %j", (r, message) => {
    expect(importMessage(r)).toBe(message);
  });
});
