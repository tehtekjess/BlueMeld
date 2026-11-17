import { describe, expect, it } from "vitest";
import { DEFAULT_LABELS } from "../test/render";
import { glossary, TERM_IDS } from "./glossary";

const EXERCISE_LABELS = {
  ...DEFAULT_LABELS,
  intel_cell: "Fusion cell",
  management: "Incident Command",
  gold: "IT Operations",
  bulletin: "Advisory",
  bulletins: "Advisories",
};

/** The sentences in a text: each ends with a full stop, a question mark or an exclamation mark and a space or the end. */
function sentences(text: string): number {
  return text.split(/[.!?](?:\s|$)/).filter((s) => s.trim()).length;
}

describe("the glossary", () => {
  it("has an entry for every term", () => {
    const g = glossary(DEFAULT_LABELS);

    expect(Object.keys(g).sort()).toEqual([...TERM_IDS].sort());
  });

  it.each(TERM_IDS)("explains %s in one plain sentence and two or three more", (id) => {
    const e = glossary(DEFAULT_LABELS)[id];

    expect(e.term).not.toBe("");
    expect(sentences(e.short)).toBe(1);
    expect(e.short).toMatch(/[.]$/);
    expect(sentences(e.long)).toBeGreaterThanOrEqual(2);
    expect(sentences(e.long)).toBeLessThanOrEqual(3);
  });

  it.each(TERM_IDS)("starts the plain meaning of %s with an ordinary word, so it can follow a colon", (id) => {
    expect(glossary(DEFAULT_LABELS)[id].short).toMatch(/^(A|[A-Z][a-z]+) /);
  });

  it("names the cells in the organization's labels", () => {
    const g = glossary(EXERCISE_LABELS);

    expect(g.intel_cell.term).toBe("Fusion cell");
    expect(g.management.term).toBe("Incident Command");
    expect(g.gold.term).toBe("IT Operations");
    expect(g.bulletin.term).toBe("Advisory");
    expect(g.management_summary.term).toBe("Summary for Incident Command");
    expect(g.ioc_candidate.short).toBe(
      "An observable the team flagged as an IOC, waiting for the Fusion cell to confirm it.",
    );
    expect(g.gold.long).toContain("Ask the IT Operations (G)");
    expect(g.ioc.long).toContain("in advisories and in the MISP");
  });

  it("never names a default label once the organization renamed it", () => {
    const text = TERM_IDS.map((id) => Object.values(glossary(EXERCISE_LABELS)[id]).join(" ")).join(" ");

    expect(text).not.toMatch(/Intel cell|Management|Gold team|[Bb]ulletin/);
  });

  it("falls back to the default labels for any the organization leaves empty", () => {
    const g = glossary({ intel_cell: "", management: "" });

    expect(g.intel_cell.term).toBe("Intel cell");
    expect(g.management.term).toBe("Management");
    expect(g.gold.term).toBe("Gold team");
    expect(g.bulletin.term).toBe("Bulletin");
  });
});
