// Property tests of the template editor's live preview (mergeLevel), which merges one level onto the template
// the server resolved for the level above. The golden vectors come from backend/tests/template_merge_vectors.json
// (a byte-identical copy; tests/test_props_templates.py checks it), so the preview must give the server's form.
// The seed is fixed so every run checks the same cases.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import vectors from "./template_merge_vectors.json";
import { applyLevel, mergeLevel, type MergedField, type RawField } from "./fields";

const RUNS = { seed: 20261003, numRuns: 400 };

interface Vector {
  name: string;
  levels: RawField[][];
  resolved: MergedField[];
}

/** Levels merged one at a time, as the preview does: each onto the form resolved for the levels above it. */
const resolveStepwise = (levels: RawField[][]): MergedField[] =>
  levels.reduce<MergedField[]>((inherited, level) => mergeLevel(inherited, level), []);

const key = fc.constantFrom("source", "dst_IP", "ß_hash");
/** Each attribute left out, null (drop the inherited value) or set. */
const storedField: fc.Arbitrary<RawField> = fc.record(
  {
    key,
    label: fc.option(fc.constantFrom("", "Ünïcode label"), { nil: null }),
    kind: fc.option(fc.constantFrom("system" as const, "observable" as const), { nil: null }),
    requirement: fc.option(fc.constantFrom("required" as const, "recommended" as const), { nil: null }),
    role: fc.option(fc.constantFrom("source" as const, "target" as const, "affected" as const), { nil: null }),
    types: fc.option(fc.subarray(["ip", "edr"]), { nil: null }),
    required_group: fc.option(fc.constant("c2"), { nil: null }),
  },
  { requiredKeys: ["key"] },
);
const removedField: fc.Arbitrary<RawField> = key.map((k) => ({ key: k, remove: true }));
const level = fc.uniqueArray(fc.oneof(storedField, removedField), { maxLength: 3, selector: (f) => f.key });
const levels = fc.array(level, { minLength: 1, maxLength: 3 });

describe("the preview resolves a template as the server does", () => {
  it.each((vectors as unknown as { cases: Vector[] }).cases.map((c) => [c.name, c] as const))(
    "golden vector: %s",
    (_name, c) => {
      expect(resolveStepwise(c.levels)).toEqual(c.resolved);
    },
  );

  it("keeps the key's case in a default label, as the server does", () => {
    expect(mergeLevel([], [{ key: "dst_IP", kind: "observable" }])[0]?.label).toBe("Dst IP");
  });

  it("upper-cases a whole first character in a default label, not half of it (regression)", () => {
    expect(mergeLevel([], [{ key: "𐐨_beacon", kind: "text" }])[0]?.label).toBe("𐐀 beacon");
  });

  it("drops the default role of a field an override turns into an observable field (regression)", () => {
    const parent = mergeLevel([], [{ key: "beacon_host", kind: "system" }]);

    const [field] = mergeLevel(parent, [{ key: "beacon_host", kind: "observable", types: ["ip"] }]);

    expect(field).not.toHaveProperty("role");
  });
});

describe("merging a level", () => {
  it("changes nothing for an empty level", () => {
    fc.assert(
      fc.property(levels, (ls) => {
        const resolved = resolveStepwise(ls);

        expect(mergeLevel(resolved, [])).toEqual(resolved);
      }),
      RUNS,
    );
  });

  it("gives the same form when the same level is applied twice", () => {
    fc.assert(
      fc.property(levels, (ls) => {
        const once = resolveStepwise(ls);

        expect(mergeLevel(once, ls.at(-1) ?? [])).toEqual(once);
      }),
      RUNS,
    );
  });

  it("leads with the level's own fields, in its order", () => {
    fc.assert(
      fc.property(levels, (ls) => {
        const own = (ls.at(-1) ?? []).filter((f) => !f.remove).map((f) => f.key);

        const keys = resolveStepwise(ls).map((f) => f.key);

        expect(keys.slice(0, own.length)).toEqual(own);
      }),
      RUNS,
    );
  });

  it("never changes the inherited form or the level", () => {
    fc.assert(
      fc.property(levels, level, (ls, next) => {
        const inherited = resolveStepwise(ls);
        const before = JSON.stringify([inherited, next]);

        mergeLevel(inherited, next);

        expect(JSON.stringify([inherited, next])).toBe(before);
      }),
      RUNS,
    );
  });

  it("gives a role to system fields only, and a label and a requirement to every field", () => {
    fc.assert(
      fc.property(levels, (ls) => {
        const resolved = resolveStepwise(ls);

        expect(resolved.filter((f) => f.role).map((f) => f.key)).toEqual(
          resolved.filter((f) => f.kind === "system").map((f) => f.key),
        );
        expect(resolved.every((f) => f.label !== undefined && f.requirement !== undefined)).toBe(true);
      }),
      RUNS,
    );
  });

  it("leaves a role on a system field only, when one level is applied to one field", () => {
    fc.assert(
      fc.property(levels, storedField, (ls, f) => {
        const inherited = resolveStepwise(ls).find((x) => x.key === f.key);

        const effective = applyLevel(inherited, f);

        expect(effective.role === undefined || effective.kind === "system").toBe(true);
      }),
      RUNS,
    );
  });
});
