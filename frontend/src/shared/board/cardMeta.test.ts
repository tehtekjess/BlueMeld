import { describe, expect, it } from "vitest";
import cards from "../../test/fixtures/api/investigation-cards.json";
import type { Chip } from "../types";
import { obsLabel } from "../observables/labels";
import { metaNumber, metaString, metaStrings, metaSuggestion } from "./cardMeta";
import { chipTitle, iocClass } from "./chips";
import { evidenceDownloadUrl, evidenceUrl } from "./evidence";
import { ROLE_BADGE } from "./roleBadge";

const systemMeta = cards.find((c) => c.kind === "system")!.meta;
const suggestion = {
  type: "tie_observable",
  observable_id: "obs_1",
  value: "7z.exe",
  observable_type: "file",
  field_key: "tool",
  ttp_report_id: "ttp_1",
  status: "open",
};

describe("card meta", () => {
  it.each([
    ["a text field", { platform: "Splunk" }, "platform", "Splunk"],
    ["a recorded system card's type", systemMeta, "type", "action_request"],
    ["a number", { platform: 3 }, "platform", undefined],
    ["a missing field", {}, "platform", undefined],
    ["null", { platform: null }, "platform", undefined],
  ])("reads text from %s", (_case, meta, key, value) => {
    expect(metaString(meta, key)).toBe(value);
  });

  it.each([
    ["a number", { version: 2 }, 2],
    ["zero", { version: 0 }, 0],
    ["text", { version: "2" }, undefined],
    ["a missing field", {}, undefined],
  ])("reads a number from %s", (_case, meta, value) => {
    expect(metaNumber(meta, "version")).toBe(value);
  });

  it.each([
    ["a list of text", { questions: ["Who ran it?", "When?"] }, ["Who ran it?", "When?"]],
    ["a list with other items", { questions: ["Who ran it?", 3, null, { q: 1 }] }, ["Who ran it?"]],
    ["an empty list", { questions: [] }, []],
    ["text instead of a list", { questions: "Who ran it?" }, []],
    ["a missing field", {}, []],
  ])("reads a list of text from %s", (_case, meta, value) => {
    expect(metaStrings(meta, "questions")).toEqual(value);
  });

  it("reads a Management suggestion", () => {
    expect(metaSuggestion({ suggestion })).toEqual(suggestion);
  });

  it.each([
    ["no suggestion", {}],
    ["null", { suggestion: null }],
    ["text", { suggestion: "tie it" }],
    ["one without a status", { suggestion: { ...suggestion, status: undefined } }],
    ["one whose value isn't text", { suggestion: { ...suggestion, value: 7 } }],
    ["one without a type", { suggestion: { ...suggestion, type: null } }],
  ])("finds no suggestion in %s", (_case, meta) => {
    expect(metaSuggestion(meta)).toBeUndefined();
  });
});

describe("chips", () => {
  const recorded = cards.flatMap((c) => c.chips as Chip[]).find((c) => c.confirmed)!;

  it.each([
    ["a tagged chip", { confirmed: true, ioc: "unassessed" }, ""],
    ["an IOC", { confirmed: true, ioc: "yes" }, " · IOC"],
    ["an IOC candidate", { confirmed: true, ioc: "candidate" }, " · IOC candidate"],
    ["a chip not yet tagged", { confirmed: false, ioc: "unassessed" }, " (click to tag)"],
    ["a chip without an IOC state", { confirmed: true, ioc: undefined }, ""],
  ])("titles %s with its type, value and state", (_case, over, suffix) => {
    const chip = { ...recorded, ...over } as Chip;

    expect(chipTitle(chip)).toBe(`${obsLabel(recorded.type, recorded.subtype)}: ${recorded.value}${suffix}`);
  });

  it.each([
    ["yes", "ioc"],
    ["candidate", "ioc-candidate"],
    ["no", ""],
    ["unassessed", ""],
    [undefined, ""],
  ])("marks an IOC state of %j with %j", (ioc, cls) => {
    expect(iocClass({ ioc } as Pick<Chip, "ioc">)).toBe(cls);
  });
});

describe("role badges", () => {
  const labels = { intel_cell: "Fusion cell", gold: "Platform team", management: "Leadership" };

  it.each([
    ["intel", "Fusion cell", "Intel"],
    ["gold", "Platform team", "Gold"],
    ["management", "Leadership", "Management"],
    ["coach", "Coach", "Coach"],
    ["integration", "Integration", "Integration"],
  ])("labels the %s role in the organization's words, or by default", (role, named, fallback) => {
    expect(ROLE_BADGE[role]!.label(labels)).toBe(named);
    expect(ROLE_BADGE[role]!.label({})).toBe(fallback);
  });

  it("gives the team's own roles no badge", () => {
    expect(ROLE_BADGE.investigator).toBeUndefined();
  });
});

describe("evidence links", () => {
  const evidenceId = cards.find((c) => c.evidence)!.evidence!.id;

  it("shows the evidence in the browser", () => {
    expect(evidenceUrl(evidenceId)).toBe(`/v1/evidence/${evidenceId}/download?inline=true`);
  });

  it("downloads the evidence as an attachment", () => {
    expect(evidenceDownloadUrl(evidenceId)).toBe(`/v1/evidence/${evidenceId}/download`);
  });
});
