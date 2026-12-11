import { describe, expect, it } from "vitest";
import { techQuestion, techSource, techStep } from "../../test/investigationPlan";
import { nth } from "../../test/render";
import { asNew, draftOf, edited, sameTech, sentTech, techProblem, ttpsIn, type TechDraft } from "./techDraft";

const FIRST = techStep({ id: "pst_1", what: "file_create ext:zip", looking_for: "Archives" });
const SECOND = techStep({ id: "pst_2", what: "file_create ext:rar", looking_for: "" });
const EDR = techSource({ id: "psc_1", name: "EDR", steps: [FIRST, SECOND] });
const MAIL = techSource({ id: "psc_2", name: "Mail gateway", gap: "7 days only", steps: [] });
const STORED = techQuestion({
  id: "prw_1",
  text: "Were archives created?",
  why: "They pack files",
  ttps: [
    { id: "T1560.001", name: "Archive via Utility" },
    { id: "T1074", name: null },
  ],
  sources: [EDR, MAIL],
});
const DRAFT = draftOf(STORED);

/** What saving the stored technical question sends when nothing in it is changed. */
const SENT = {
  text: "Were archives created?",
  why: "They pack files",
  ttps: ["T1560.001", "T1074"],
  sources: [
    {
      id: "psc_1",
      name: "EDR",
      gap: "",
      steps: [
        { id: "pst_1", what: "file_create ext:zip", looking_for: "Archives" },
        { id: "pst_2", what: "file_create ext:rar", looking_for: "" },
      ],
    },
    { id: "psc_2", name: "Mail gateway", gap: "7 days only", steps: [] },
  ],
};

describe("What saving a technical question sends", () => {
  it("is what is stored, with its ids and without its results, when nothing is changed", () => {
    expect(sentTech(DRAFT)).toEqual(SENT);
    expect(sameTech(sentTech(DRAFT), SENT)).toBe(true);
  });

  it("is trimmed, with the line breaks of a query kept", () => {
    let d = edited(DRAFT, { do: "words", set: { text: " Any archives? ", why: "\n", ttps: " t1059,  T1074.002 " } });
    d = edited(d, { do: "step", source: "psc_1", step: "pst_1", set: { what: " a\n| b \n", looking_for: " c " } });
    d = edited(d, { do: "source", source: "psc_2", set: { name: " Proxy ", gap: " " } });

    const sent = sentTech(d);

    expect([sent.text, sent.why, sent.ttps]).toEqual(["Any archives?", "", ["T1059", "T1074.002"]]);
    expect(nth(nth(sent.sources, 0).steps, 0)).toEqual({ id: "pst_1", what: "a\n| b", looking_for: "c" });
    expect(nth(sent.sources, 1)).toEqual({ id: "psc_2", name: "Proxy", gap: "", steps: [] });
  });

  it("leaves out a new source or query that nothing is written in", () => {
    let d = edited(DRAFT, { do: "add source" });
    d = edited(d, { do: "add step", source: "psc_1" });

    expect(sentTech(d)).toEqual(SENT);
  });

  it("keeps a stored source or query that was emptied, for its problem to be said", () => {
    const d = edited(DRAFT, { do: "step", source: "psc_1", step: "pst_2", set: { what: " " } });

    expect(nth(sentTech(d).sources, 0).steps).toHaveLength(2);
    expect(techProblem(sentTech(d))).toBe("Write what to run, in every query or action.");
  });

  it("has no ids once it is to be added again", () => {
    const sent = asNew(sentTech(DRAFT));

    expect(JSON.stringify(sent)).not.toContain('"id"');
    expect(sent.sources.map((s) => [s.name, s.gap, s.steps.length])).toEqual([
      ["EDR", "", 2],
      ["Mail gateway", "7 days only", 0],
    ]);
  });
});

describe("Editing a technical question", () => {
  it("adds a source with a query to write, and a query to a source", () => {
    let d = edited(DRAFT, { do: "add source" });
    const added = nth(d.sources, -1);
    d = edited(d, { do: "add step", source: added.key });
    d = edited(d, { do: "source", source: added.key, set: { name: "Proxy" } });
    d = edited(d, { do: "step", source: added.key, step: nth(added.steps, 0).key, set: { what: "dest=*" } });

    expect(nth(sentTech(d).sources, -1)).toEqual({
      name: "Proxy",
      gap: "",
      steps: [{ what: "dest=*", looking_for: "" }],
    });
    expect(nth(d.sources, -1).steps).toHaveLength(2);
    expect(new Set(nth(d.sources, -1).steps.map((k) => k.key)).size).toBe(2);
  });

  it("takes a source or a query out", () => {
    let d = edited(DRAFT, { do: "drop source", source: "psc_2" });
    d = edited(d, { do: "drop step", source: "psc_1", step: "pst_1" });

    expect(sentTech(d).sources).toEqual([
      { id: "psc_1", name: "EDR", gap: "", steps: [{ id: "pst_2", what: "file_create ext:rar", looking_for: "" }] },
    ]);
  });

  it("leaves what it doesn't touch as it is, so only what is typed in is drawn again", () => {
    const d = edited(DRAFT, { do: "step", source: "psc_1", step: "pst_1", set: { what: "x" } });

    expect(nth(d.sources, 1)).toBe(nth(DRAFT.sources, 1));
    expect(nth(nth(d.sources, 0).steps, 1)).toBe(nth(nth(DRAFT.sources, 0).steps, 1));
    expect(nth(nth(d.sources, 0).steps, 0)).not.toBe(nth(nth(DRAFT.sources, 0).steps, 0));
  });

  it("takes another draft in its place", () => {
    const other: TechDraft = { text: "Other", why: "", ttps: "", sources: [] };

    expect(edited(DRAFT, { do: "take", draft: other })).toBe(other);
  });
});

describe("Why a technical question can't be saved", () => {
  it.each([
    ["without its words", { do: "words", set: { text: "  " } }, "Write the technical question."],
    [
      "with a TTP that isn't a technique",
      { do: "words", set: { ttps: "T1059, phishing" } },
      "Write a TTP as a technique's ID, such as T1059 or T1059.001, and not “PHISHING”.",
    ],
    ["with a source that has no name", { do: "source", source: "psc_1", set: { name: " " } }, "Name every source."],
    [
      "with a query that isn't written",
      { do: "step", source: "psc_1", step: "pst_1", set: { what: "" } },
      "Write what to run, in every query or action.",
    ],
  ] as const)("%s", (_, edit, problem) => {
    expect(techProblem(sentTech(DRAFT))).toBeNull();
    expect(techProblem(sentTech(edited(DRAFT, edit)))).toBe(problem);
  });

  it("with what a new query looks for, and not the query", () => {
    const d = edited(DRAFT, { do: "add step", source: "psc_2" });
    const { key } = nth(nth(d.sources, 1).steps, 0);

    const half = edited(d, { do: "step", source: "psc_2", step: key, set: { looking_for: "Something" } });

    expect(techProblem(sentTech(half))).toBe("Write what to run, in every query or action.");
  });
});

describe("The technique ids typed", () => {
  it.each([
    ["", []],
    ["T1059", ["T1059"]],
    [" t1059,T1074.002 ;  T1560\nT1 ", ["T1059", "T1074.002", "T1560", "T1"]],
  ])("in %j", (typed, ids) => {
    expect(ttpsIn(typed)).toEqual(ids);
  });
});
