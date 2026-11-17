import { describe, expect, it } from "vitest";
import type { TTPReport } from "@shared/types";
import board from "../../../test/fixtures/api/investigation.json";
import adjacent from "../../../test/fixtures/api/investigation-adjacent.json";
import recorded from "../../../test/fixtures/api/ttp-report.json";
import { editableHere, isElsewhere, lockedReason } from "./status";

const invId = board.investigation.id;
const perms = board.permissions;
const here = { invId, perms };
const LABELS = { intel: "Fusion cell", management: "Management" };
const other = adjacent[0]!.investigation;

function report(o: Partial<TTPReport> = {}): TTPReport {
  return { ...(recorded as unknown as TTPReport), investigation_id: invId, ...o };
}

/** The recorded report as it would be on the adjacent board. */
function elsewhere(o: Partial<TTPReport> = {}): TTPReport {
  return report({
    investigation_id: other.id,
    investigations: [...recorded.investigations, { ...other }],
    ...o,
  });
}

describe("isElsewhere", () => {
  it.each([
    ["this board's report", report(), false],
    ["another board's report", elsewhere(), true],
  ])("%s: %s", (_what, t, out) => {
    expect(isElsewhere(t, here)).toBe(out);
  });
});

describe("editableHere", () => {
  it.each([
    ["nothing loaded", undefined, here, false],
    ["a frozen report", report({ editable: false }), here, false],
    ["an editable draft", report({ editable: true }), here, true],
    ["an editable draft on another board", elsewhere({ editable: true }), here, false],
    [
      "an editable draft, the board closed",
      report({ editable: true }),
      { invId, perms: { ...perms, can_edit: false } },
      false,
    ],
    ["an editable draft, not the team", report({ editable: true }), { invId, perms: { ...perms, team: false } }, false],
  ])("%s: %s", (_what, t, b, out) => {
    expect(editableHere(t, b)).toBe(out);
  });
});

describe("lockedReason", () => {
  const review = "Frozen while the Fusion cell reviews it. Comment below; it unlocks if it is returned.";

  it.each([
    ["submitted", {}, review],
    ["intel_review", {}, review],
    ["external_review", {}, review],
    [
      "with_management",
      {},
      "Frozen while Management decides on it. Comment below; the Fusion cell can return it to you.",
    ],
    ["accepted", {}, "Accepted as v1. A lead can reopen it to send an update."],
    ["accepted", { current_version: null }, "Accepted. A lead can reopen it to send an update."],
    ["withdrawn", { withdrawn_reason: "duplicate of BLUE1-T4" }, "Withdrawn: duplicate of BLUE1-T4."],
    ["withdrawn", { withdrawn_reason: null }, "Withdrawn."],
    ["draft", {}, ""],
    ["returned", {}, ""],
  ] as const)("a %s report %j: %j", (status, o, reason) => {
    expect(lockedReason(report({ raw_status: status, ...o }), here, LABELS)).toBe(reason);
  });

  it("says a draft is read-only when the team can't edit the board", () => {
    const closed = { invId, perms: { ...perms, can_edit: false } };

    expect(lockedReason(report({ raw_status: "draft" }), closed, LABELS)).toBe("Read-only on this board.");
  });

  it("names the board another board's report belongs to", () => {
    expect(lockedReason(elsewhere(), here, LABELS)).toBe(
      `This report belongs to #${other.number} ${other.title}; edit it there.`,
    );
  });

  it("says 'another board' when that board isn't listed", () => {
    expect(lockedReason(elsewhere({ investigations: [] }), here, LABELS)).toBe(
      "This report belongs to another board; edit it there.",
    );
  });
});
