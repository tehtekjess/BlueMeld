import { describe, expect, it } from "vitest";
import type { BoardHeader, Permissions } from "@shared/types";
import board from "../../../test/fixtures/api/investigation.json";
import { abilitiesOn } from "./abilities";

const recorded = board as unknown as BoardHeader;

function on(perms: Partial<Permissions>, coach: Partial<BoardHeader["coach"]> = {}): ReturnType<typeof abilitiesOn> {
  return abilitiesOn({
    ...recorded,
    permissions: { ...recorded.permissions, ...perms },
    coach: { ...recorded.coach, ...coach },
  });
}

const NOTHING = {
  post: false,
  attach: false,
  edit: false,
  reportTtp: false,
  adjacency: false,
  link: false,
  teamPost: false,
  coach: false,
  raiseAction: false,
};

describe("abilitiesOn", () => {
  it("allows nothing while the board loads", () => {
    expect(abilitiesOn(undefined)).toEqual(NOTHING);
  });

  it("allows the recorded lead everything on the open board", () => {
    expect(on({})).toEqual({
      post: true,
      attach: true,
      edit: true,
      reportTtp: true,
      adjacency: true,
      link: true,
      teamPost: true,
      coach: true,
      raiseAction: true,
    });
  });

  it.each([
    ["the coach is paused", {}, { paused: true }, { coach: false }],
    [
      "the board is closed",
      { can_post: false, can_edit: false, can_report_ttp: false, can_raise_action: false },
      {},
      { ...NOTHING, adjacency: true, link: true },
    ],
    [
      "the incident is archived",
      { can_link: false, can_post: false, can_edit: false, can_report_ttp: false, can_raise_action: false },
      {},
      { ...NOTHING, adjacency: true },
    ],
    ["the team may not report TTPs", { can_report_ttp: false }, {}, { reportTtp: false }],
    ["the team may not edit", { can_edit: false }, {}, { edit: false, reportTtp: false }],
    [
      "the Intel cell visits",
      { team: false, intel: true },
      {},
      { attach: false, edit: false, reportTtp: false, teamPost: false, coach: false },
    ],
    [
      "an outsider reads",
      { team: false, intel: false, can_link: false, can_post: false, can_raise_action: false },
      {},
      NOTHING,
    ],
  ])("when %s", (_when, perms, coach, changed) => {
    expect(on(perms, coach)).toEqual({ ...on({}), ...changed });
  });
});
