import { describe, expect, it } from "vitest";
import { ALICE, LEE, change, emptyPlanList, hypothesis, planList, planTactics } from "../../test/planList";
import {
  changedFields,
  changeShown,
  draftOf,
  sameIds,
  tacticGroups,
  tacticNameIn,
  type HypothesisDraft,
  waitingWords,
} from "./hypotheses";
import { ownChange } from "./suggestForm";
import { tacticGloss, tacticName } from "./tactics";

describe("The plan by tactic", () => {
  it("has every tactic in the server's order, with what is under each", () => {
    const groups = tacticGroups(
      planList({
        hypotheses: [
          hypothesis({ id: "a", tactic: "persistence" }),
          hypothesis({ id: "b", tactic: "initial-access" }),
          hypothesis({ id: "c", tactic: "persistence", change: change() }),
          hypothesis({ id: "d", tactic: "persistence", state: "suggested" }),
        ],
        tactics: planTactics({ persistence: 4 }),
      }),
    );

    expect(groups).toHaveLength(14);
    expect(groups.map((g) => g.id).slice(0, 3)).toEqual(["reconnaissance", "resource-development", "initial-access"]);
    const persistence = groups.find((g) => g.id === "persistence")!;
    expect(persistence.hypotheses.map((h) => h.id)).toEqual(["a", "c", "d"]);
    // what is suggested isn't on the plan yet; a change that waits counts beside it
    expect(persistence).toMatchObject({ current: 2, waiting: 2, ttpReports: 4, unexpected: false });
  });

  it.each([
    { case: "TTP reports and no hypothesis", reports: 1, hypotheses: [], unexpected: true },
    {
      case: "TTP reports and only a suggested one",
      reports: 1,
      hypotheses: [hypothesis({ tactic: "impact", state: "suggested" })],
      unexpected: true,
    },
    {
      case: "TTP reports and a hypothesis",
      reports: 1,
      hypotheses: [hypothesis({ tactic: "impact" })],
      unexpected: false,
    },
    { case: "neither", reports: 0, hypotheses: [], unexpected: false },
  ])("marks a tactic with $case: $unexpected", ({ reports, hypotheses, unexpected }) => {
    const groups = tacticGroups(planList({ hypotheses, tactics: planTactics({ impact: reports }) }));

    expect(groups.find((g) => g.id === "impact")!.unexpected).toBe(unexpected);
    expect(groups.filter((g) => g.unexpected)).toHaveLength(unexpected ? 1 : 0);
  });

  it("keeps a hypothesis under a tactic the catalog no longer holds, after the others", () => {
    const groups = tacticGroups(emptyPlanList({ hypotheses: [hypothesis({ tactic: "evasion-of-old" })] }));

    expect(groups).toHaveLength(15);
    expect(groups.at(-1)).toMatchObject({ id: "evasion-of-old", name: "evasion-of-old", current: 1, ttpReports: 0 });
    expect(groups.at(-1)!.gloss).toBeUndefined();
  });

  it("names a tactic as the rest of BlueMeld does, and one it has no words for as the catalog does", () => {
    expect(tacticName({ id: "initial-access", name: "Initial Access" })).toBe("Initial access");
    expect(tacticName({ id: "brand-new", name: "Brand New" })).toBe("Brand New");
    expect(tacticGloss("initial-access")).toBe("How the actor got in");
    expect(tacticGloss("brand-new")).toBeUndefined();
    const groups = tacticGroups(
      emptyPlanList({ tactics: [{ id: "brand-new", name: "Brand New", ttp_reports: 0, not_expected: null }] }),
    );
    expect(tacticNameIn(groups, "brand-new")).toBe("Brand New");
    expect(tacticNameIn(groups, "impact")).toBe("Impact");
  });

  it("has a line in plain words for every tactic the server lists", () => {
    expect(
      planTactics()
        .filter((t) => tacticGloss(t.id) === undefined)
        .map((t) => t.id),
    ).toEqual([]);
  });
});

const FROM: HypothesisDraft = {
  tactic: "impact",
  text: "The actor wipes disks",
  why: "One was wiped.",
  requirement_ids: ["r1", "r2"],
  verdict: "testing",
};

describe("Editing a hypothesis", () => {
  it.each([
    { field: "its words", draft: { text: "The actor wipes every disk" }, sent: { text: "The actor wipes every disk" } },
    { field: "its tactic", draft: { tactic: "execution" }, sent: { tactic: "execution" } },
    { field: "why, emptied", draft: { why: "  " }, sent: { why: "" } },
    { field: "the verdict", draft: { verdict: "refuted" as const }, sent: { verdict: "refuted" } },
    { field: "the requirements", draft: { requirement_ids: ["r2"] }, sent: { requirement_ids: ["r2"] } },
    { field: "no more than its spaces", draft: { text: " The actor wipes disks " }, sent: {} },
    { field: "the order of the requirements", draft: { requirement_ids: ["r2", "r1"] }, sent: {} },
  ])("sends only what changed: $field", ({ draft, sent }) => {
    expect(changedFields(FROM, { ...FROM, ...draft })).toEqual(sent);
  });

  it("starts from the hypothesis, with the reader's own waiting change made", () => {
    const h = hypothesis({ text: "Old", why: "Because", change: change({ by: LEE, text: "New", why: "" }) });

    expect(ownChange(h, LEE.id!)).toBe(h.change);
    expect(ownChange(h, ALICE.id!)).toBeNull();
    expect(draftOf(h, null)).toMatchObject({ text: "Old", why: "Because" });
    // an emptied field is a change; one left alone (null) isn't
    expect(draftOf(h, ownChange(h, LEE.id!))).toMatchObject({ text: "New", why: "", tactic: h.tactic });
  });

  it.each([
    { a: ["x", "y"], b: ["y", "x"], same: true },
    { a: [], b: [], same: true },
    { a: ["x"], b: ["x", "y"], same: false },
    { a: ["x", "z"], b: ["x", "y"], same: false },
  ])("compares the ids $a and $b: $same", ({ a, b, same }) => {
    expect(sameIds(a, b)).toBe(same);
  });
});

describe("A suggested change, against the hypothesis as it is now", () => {
  const places = new Map([
    ["r1", 1],
    ["r2", 2],
    ["r3", 3],
  ]);
  const h = hypothesis({ text: "Old", why: "Because", tactic: "impact", requirement_ids: ["r1", "r2"] });

  it("shows what it sets to something else, and nothing it leaves alone", () => {
    expect(changeShown(h, change({ text: "New", tactic: "impact" }), places)).toEqual({
      text: "New",
      tactic: null,
      why: null,
      added: [],
      removed: [],
      unnamed: false,
      nothing: false,
    });
    expect(changeShown(h, change({ why: "" }), places)).toMatchObject({ why: "", nothing: false });
  });

  it("shows the requirements it adds and takes away, by place, leaving out one no longer on the list", () => {
    const c = change({ requirement_ids: ["r_closed", "r3", "r2"] });

    expect(changeShown(h, c, places)).toMatchObject({ added: [3], removed: [1], nothing: false });
  });

  it("says that it changes the requirements when they couldn't be loaded, and which can't be said", () => {
    const c = change({ requirement_ids: ["r1"] });

    expect(changeShown(h, c, null)).toMatchObject({ added: [], removed: [], unnamed: true, nothing: false });
    expect(changeShown(h, change({ text: "New" }), null)).toMatchObject({ unnamed: false, nothing: false });
  });

  it.each([
    { case: "the plan says it already", c: change({ text: "Old", requirement_ids: ["r2", "r1"] }) },
    { case: "it only adds a requirement closed since", c: change({ requirement_ids: ["r1", "r2", "r_closed"] }) },
  ])("has nothing to show when $case", ({ c }) => {
    expect(changeShown(h, c, places).nothing).toBe(true);
  });
});

describe("What waits under a tactic, in words", () => {
  it.each([
    { suggested: 0, waiting: 0, says: "" },
    { suggested: 2, waiting: 2, says: "2 suggested" },
    { suggested: 0, waiting: 1, says: "1 change waiting" },
    { suggested: 0, waiting: 3, says: "3 changes waiting" },
    { suggested: 1, waiting: 3, says: "3 waiting" },
  ])("says '$says' for $waiting waiting, $suggested of them suggested", ({ says, ...g }) => {
    expect(waitingWords(g)).toBe(says);
  });
});
