import { describe, expect, it } from "vitest";
import type { ObservableRelation, RelationVerb } from "../types";
import { RELATION_VERBS, relationSentence, relationWords, verbLabel } from "./relations";

function rel(verb: RelationVerb, direction: "out" | "in"): ObservableRelation {
  const other = {
    id: "obs_b",
    type: "ip",
    subtype: "ipv4",
    label: "IPv4",
    value: "203.0.113.44",
    ioc: "unassessed" as const,
    ioc_by_role: null,
    ioc_note: "",
    common: false,
    first_seen: "2026-10-01T00:00:00Z",
  };
  return { id: 1, verb, direction, other, evidence_ids: [], note: "" };
}

describe("how a relation between two values reads", () => {
  it("offers the four relations the API records, each with a hint", () => {
    expect(RELATION_VERBS.map((v) => v.value)).toEqual(["resolves_to", "parent_of", "contains", "related_to"]);
    expect(RELATION_VERBS.every((v) => v.hint)).toBe(true);
  });

  it.each([
    ["resolves_to", "resolves to"],
    ["parent_of", "is the parent of"],
    ["contains", "contains"],
    ["related_to", "is related to"],
  ] as const)("reads %s as %s", (verb, label) => {
    expect(verbLabel(verb)).toBe(label);
  });

  it("reads from the value it starts from, and back from the other", () => {
    expect(relationWords(rel("resolves_to", "out"))).toEqual({ before: "resolves to ", after: "" });
    expect(relationWords(rel("parent_of", "in"))).toEqual({ before: "", after: " is the parent of it" });
  });

  it("makes a whole sentence", () => {
    expect(relationSentence("cdn-update.example", "resolves_to", "203.0.113.44")).toBe(
      "cdn-update.example resolves to 203.0.113.44",
    );
  });
});
