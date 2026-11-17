import { describe, expect, it } from "vitest";
import type { BoardHeader, Permissions } from "@shared/types";
import board from "../../../test/fixtures/api/investigation.json";
import { readOnlyReason } from "./text";

const recorded = board as unknown as BoardHeader;

function boardWith(status: BoardHeader["investigation"]["raw_status"], perms: Partial<Permissions> = {}): BoardHeader {
  return {
    ...recorded,
    investigation: { ...recorded.investigation, raw_status: status },
    permissions: { ...recorded.permissions, ...perms },
  };
}

describe("readOnlyReason", () => {
  it.each([
    ["merged", {}, "This board was consolidated into another; its cards live on there."],
    ["closed", {}, expect.stringMatching(/^This board is closed: .* A lead can reopen it\.$/)],
    ["open", { team: false, intel: false }, "Read-only."],
    ["open", { team: false, intel: true }, undefined],
    ["open", {}, undefined],
    ["draft", {}, undefined],
  ] as const)("a %s board with %j says %j", (status, perms, reason) => {
    expect(readOnlyReason(boardWith(status, perms))).toEqual(reason);
  });

  it.each(["open", "closed"] as const)(
    "an %s board in an archived incident says the incident is archived",
    (status) => {
      expect(readOnlyReason({ ...boardWith(status), archived: true })).toEqual(
        "The incident is archived: this board and everything on it are read-only. An administrator can unarchive it.",
      );
    },
  );
});
