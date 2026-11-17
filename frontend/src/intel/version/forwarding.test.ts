import { describe, expect, it } from "vitest";
import draftSample from "../../test/fixtures/api/intel-version-draft.json";
import versionsSample from "../../test/fixtures/api/intel-versions.json";
import type { Version, VersionDraft } from "@shared/types";
import { externalStage, forwardedText, forwardLabel, forwardTitle } from "./forwarding";

const draft = { ...(draftSample as unknown as VersionDraft), next_number: 2 };
const version = { ...(versionsSample[0] as unknown as Version), number: 2 };
const judging = { key: "judging", label: "Judging", kind: "external", owner_role: null };
const toExternal: VersionDraft = { ...draft, next_stage: judging, creates_version: false };
const lastStage: VersionDraft = { ...draft, next_stage: null };

describe("externalStage", () => {
  it.each([
    ["an external stage that makes no version", toExternal, judging],
    ["Management, which gets a version", draft, null],
    ["no next stage", { ...lastStage, creates_version: false }, null],
  ])("is the stage for %s", (_what, d, stage) => {
    expect(externalStage(d)).toEqual(stage);
  });
});

describe("forwardLabel", () => {
  it.each([
    ["to an external stage", toExternal, "Forward to Judging"],
    ["into Management", draft, "Forward as v2"],
    ["as the last stage", lastStage, "Accept as v2"],
  ])("reads %s", (_where, d, label) => {
    expect(forwardLabel(d)).toBe(label);
  });
});

describe("forwardTitle", () => {
  it.each([
    [false, 0, "The report is not with the Fusion cell"],
    [false, 2, "The report is not with the Fusion cell"],
    [true, 1, "Clear the version check first"],
    [true, 0, undefined],
  ])("with forwarding allowed %s and %i open items: %s", (canForward, blocking, title) => {
    expect(forwardTitle(canForward, blocking, "Fusion cell")).toBe(title);
  });
});

describe("forwardedText", () => {
  it.each([
    ["a version into Management", version, draft, "Forwarded to the Board as v2"],
    ["a version as the last stage", version, lastStage, "Accepted as v2"],
    ["no version, to an external stage", null, toExternal, "Forwarded to Judging"],
    ["no version and no stage named", null, lastStage, "Forwarded to the next stage"],
  ])("says %s", (_what, v, d, text) => {
    expect(forwardedText(v, d, "the Board")).toBe(text);
  });
});
