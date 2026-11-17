import { describe, expect, it } from "vitest";
import templatesSample from "../../test/fixtures/api/intel-ttp-templates.json";
import resolvedSample from "../../test/fixtures/api/intel-ttp-template-resolved.json";
import type { ResolvedTemplate } from "@shared/types";
import {
  applyLevel,
  cleanField,
  INHERITED_NOT_LOADED,
  levelId,
  mergeLevel,
  parentOf,
  templateProblems,
  type MergedField,
  type RawField,
  type TemplateRow,
} from "./fields";

const templates = templatesSample as unknown as TemplateRow[];
const base = templates.find((t) => t.attack_id === null)!;
const viaService = templates.find((t) => t.attack_id === "T1566.003")!;
const resolved = (resolvedSample as unknown as ResolvedTemplate).fields as MergedField[];
const sender = resolved.find((f) => f.key === "sender")!;

describe("levelId and parentOf", () => {
  it.each([
    [null, "base"],
    ["T1566.001", "T1566.001"],
  ])("names the level %s as %s", (attackId, id) => {
    expect(levelId(attackId)).toBe(id);
  });

  it.each([
    [null, undefined],
    ["T1566", null],
    ["T1566.001", "T1566"],
  ])("gives %s the parent %s", (attackId, parent) => {
    expect(parentOf(attackId)).toBe(parent);
  });
});

describe("applyLevel", () => {
  it("sets this level's attributes over the inherited ones, keeping the inherited order", () => {
    const out = applyLevel(sender, { key: "sender", requirement: "recommended" });

    expect(out).toEqual({ ...sender, requirement: "recommended" });
    expect(Object.keys(out)).toEqual(Object.keys(sender));
  });

  it("drops an inherited attribute set to null, and ignores undefined ones", () => {
    const out = applyLevel(sender, { key: "sender", context: null, help: undefined });

    expect(out).not.toHaveProperty("context");
    expect(out).not.toHaveProperty("help");
    expect(out.label).toBe(sender.label);
  });

  it("starts a field nothing is inherited for from its key", () => {
    expect(applyLevel(undefined, { key: "lure", kind: "text" })).toEqual({ key: "lure", kind: "text" });
  });

  it("never changes the inherited field", () => {
    const before = JSON.stringify(sender);

    applyLevel(sender, { key: "sender", types: ["user"] });

    expect(JSON.stringify(sender)).toBe(before);
  });
});

describe("cleanField", () => {
  it("drops empty attributes and blank list entries, and trims the key and list entries", () => {
    const f: RawField = { key: " lure ", label: "", help: "Why", options: [" High ", "", "  ", "Low"] };

    expect(cleanField(f)).toEqual({ key: "lure", help: "Why", options: ["High", "Low"] });
  });

  it("keeps null, which drops an inherited value", () => {
    expect(cleanField({ key: "target", help: null })).toEqual({ key: "target", help: null });
  });
});

describe("mergeLevel", () => {
  it("resolves a level onto what it inherits: overrides, removals, then new fields first", () => {
    const merged = mergeLevel(resolved, viaService.fields);

    expect(merged.map((f) => f.key)).toEqual([
      "service",
      "sender",
      ...resolved.map((f) => f.key).filter((k) => !["sender", "subject", "sending_ip"].includes(k)),
    ]);
    expect(merged.find((f) => f.key === "sender")?.types).toEqual(["user", "email"]);
  });

  it("skips a field without a key", () => {
    expect(mergeLevel([], [{ key: "", kind: "text" }])).toEqual([]);
  });

  it.each<[string, RawField, Partial<MergedField>]>([
    ["a system field named for a role takes that role", { key: "source", kind: "system" }, { role: "source" }],
    ["any other system field is affected", { key: "jump_host", kind: "system" }, { role: "affected" }],
    ["a label is made from the key", { key: "beacon_interval", kind: "number" }, { label: "Beacon interval" }],
    ["a field is recommended by default", { key: "note", kind: "text" }, { requirement: "recommended" }],
  ])("fills in the server's defaults: %s", (_rule, field, expected) => {
    const [merged] = mergeLevel([], [field]);

    expect(merged).toMatchObject(expected);
  });

  it("does not change the inherited fields", () => {
    const before = JSON.stringify(resolved);

    mergeLevel(resolved, [{ key: "sender", label: "Changed" }]);

    expect(JSON.stringify(resolved)).toBe(before);
  });
});

describe("templateProblems", () => {
  const preview = (fields: RawField[]) => mergeLevel([], fields);

  it("finds nothing wrong with the recorded base template", () => {
    expect(
      templateProblems({ fields: base.fields, preview: preview(base.fields), isBase: true, inheritedLoaded: true }),
    ).toEqual([]);
  });

  it.each<[string, RawField[], string]>([
    ["a blank key", [{ key: " ", kind: "support" }], "Every field needs a key."],
    [
      "a duplicate key",
      [
        { key: "x", kind: "support" },
        { key: "x", kind: "text" },
      ],
      "Duplicate field x.",
    ],
    [
      "a choice without options",
      [
        { key: "sev", kind: "enum" },
        { key: "s", kind: "support" },
      ],
      "Sev: a choice field needs options.",
    ],
    ["a field without a kind", [{ key: "lure" }, { key: "s", kind: "support" }], "Lure: pick a kind."],
    [
      "a base without a support field",
      [{ key: "note", kind: "text" }],
      'The base template needs an "events or evidence" (support) field.',
    ],
  ])("reports %s", (_case, fields, problem) => {
    expect(templateProblems({ fields, preview: preview(fields), isBase: true, inheritedLoaded: true })).toContain(
      problem,
    );
  });

  it("waits for the inherited form before judging kinds or saving, and asks no support field of an override", () => {
    const fields: RawField[] = [{ key: "lure" }];

    expect(templateProblems({ fields, preview: preview(fields), isBase: false, inheritedLoaded: false })).toEqual([
      INHERITED_NOT_LOADED,
    ]);
  });
});
