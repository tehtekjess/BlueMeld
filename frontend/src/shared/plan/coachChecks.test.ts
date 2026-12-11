// The coach's checks as the panel words them (SPEC 5), what each lets the reader do from the panel, and where each
// stands against the plan as it is now: open, done since the review, or gone from the plan.
import { describe, expect, it } from "vitest";
import type { PlanKnown, PlanList, PlanRequirement } from "@shared/types";
import list from "../../test/fixtures/api/workspace-plan-list.json";
import top from "../../test/fixtures/api/workspace-plan.json";
import requirements from "../../test/fixtures/api/workspace-plan-requirements.json";
import { nth } from "../../test/render";
import { checkLine, type CheckContext } from "./coachChecks";

const plan = list as unknown as PlanList;
const ctx: CheckContext = {
  list: plan,
  assumptions: top.assumptions as unknown as PlanKnown[],
  requirements: requirements.requirements as unknown as PlanRequirement[],
  management: "Management",
};
const unloaded: CheckContext = {
  list: undefined,
  assumptions: undefined,
  requirements: undefined,
  management: "Leads",
};

/** The plan with nothing on it under a hypothesis, or for a requirement. */
const without = (changes: Partial<PlanList>): CheckContext => ({ ...ctx, list: { ...plan, ...changes } });

describe("checkLine", () => {
  it("words a tactic with reports and no hypothesis, by its name and count, and offers a hypothesis under it", () => {
    const line = checkLine(ctx, { kind: "tactic_reports", tactic: "execution", reports: 2 });

    expect(line.text).toBe("Execution has 2 TTP reports and no hypothesis.");
    expect(line.read).toBe("The TTP reports under Execution");
    expect(line.state).toBe("open");
    expect(line.act).toEqual({ label: "Suggest a hypothesis", dialog: { kind: "hypothesis", tactic: "execution" } });
  });

  it("words a tactic marked not expected that has a report, and keeps Add a hypothesis while it is marked", () => {
    const marked = without({
      tactics: plan.tactics.map((t) =>
        t.id === "impact" ? { ...t, not_expected: { reason: "None", by: null, at: null } } : t,
      ) as PlanList["tactics"],
    });
    const line = checkLine(marked, { kind: "tactic_not_expected_reports", tactic: "impact", reports: 1 });

    expect(line.text).toBe("Impact is marked as not expected, and has 1 TTP report.");
    expect(line.read).toBe("The TTP reports under Impact, and why it isn't expected");
    expect(line.act?.dialog).toEqual({ kind: "hypothesis", tactic: "impact" });
  });

  it("offers to turn an untested assumption into a question, unless one waits for approval", () => {
    const untested = nth(top.assumptions, 0);
    const waiting = {
      ...nth(top.assumptions, 2),
      question: { ...nth(top.assumptions, 2).question, state: "suggested" },
    };
    const of = (c: CheckContext, a: { id: string; text: string }) =>
      checkLine(c, { kind: "assumption_untested", known_id: a.id, text: a.text });

    expect(of(ctx, untested).act?.dialog).toEqual({ kind: "question", tests: untested });
    expect(of({ ...ctx, assumptions: [waiting as unknown as PlanKnown] }, waiting)).toMatchObject({
      state: "open",
      act: null,
      note: "A question that tests it waits for approval.",
    });
  });

  it("words a requirement by its place on the list now, with the organization's name for Management", () => {
    const r = nth(requirements.requirements, 3);
    const line = checkLine(without({ hypotheses: [], questions: [] }), {
      kind: "requirement_unsupported",
      requirement_id: r.id,
      position: 0,
      text: r.text,
    });

    expect(line.text).toBe(`Nothing on the plan works toward requirement 4, “${r.text}”`);
    expect(line.read).toBe("What Management needs to know, and what sits under it");
    expect(line.act?.dialog).toEqual({ kind: "hypothesis", requirement: r.id });
  });

  it("offers nothing, and says nothing, until the plan has loaded", () => {
    const lines = [
      checkLine(unloaded, { kind: "tactic_reports", tactic: "execution", reports: 1 }),
      checkLine(unloaded, { kind: "assumption_untested", known_id: "pkn_1", text: "A" }),
      checkLine(unloaded, { kind: "hypothesis_no_question", hypothesis_id: "phy_1", text: "B", tactic: "execution" }),
      checkLine(unloaded, { kind: "requirement_unsupported", requirement_id: "req_1", position: 0, text: "C" }),
    ];

    expect(lines.map((l) => [l.state, l.act, l.note])).toEqual([
      ["open", null, null],
      ["open", null, null],
      ["open", null, null],
      ["open", null, null],
    ]);
    expect(nth(lines, 3).read).toBe("What Leads needs to know, and what sits under it");
  });
});

describe("a check the plan has answered since the review (regression: its button stayed, and a second click added a duplicate)", () => {
  const h = nth(plan.hypotheses, 2); // persistence, testing, with questions under it
  const r = nth(requirements.requirements, 1); // open, supported

  it.each([
    [
      "a hypothesis under the tactic",
      { kind: "tactic_reports" as const, tactic: h.tactic, reports: 1 },
      "A hypothesis under it is on the plan now.",
    ],
    [
      "the tactic's mark taken off",
      { kind: "tactic_not_expected_reports" as const, tactic: "execution", reports: 1 },
      "It is no longer marked as not expected.",
    ],
    [
      "a question testing the assumption",
      { kind: "assumption_untested" as const, known_id: nth(top.assumptions, 2).id, text: "Only one actor" },
      "A question on the plan tests it now.",
    ],
    [
      "the assumption ruled out",
      { kind: "assumption_untested" as const, known_id: nth(top.assumptions, 3).id, text: "The VPN" },
      "It has been ruled out since.",
    ],
    [
      "a question under the hypothesis",
      { kind: "hypothesis_no_question" as const, hypothesis_id: h.id, text: h.text, tactic: h.tactic },
      "A question under it is on the plan now.",
    ],
    [
      "a verdict on the hypothesis",
      {
        kind: "hypothesis_no_question" as const,
        hypothesis_id: nth(plan.hypotheses, 0).id,
        text: "Phishing",
        tactic: "initial-access",
      },
      "A question under it is on the plan now.",
    ],
    [
      "something working toward the requirement",
      { kind: "requirement_unsupported" as const, requirement_id: r.id, position: 1, text: r.text },
      "Something on the plan works toward it now.",
    ],
    [
      "the requirement answered",
      {
        kind: "requirement_unsupported" as const,
        requirement_id: nth(requirements.requirements, 0).id,
        position: 0,
        text: "Data?",
      },
      "It has been answered since.",
    ],
  ])("is done, with nothing to do: %s", (_, check, note) => {
    expect(checkLine(ctx, check)).toMatchObject({ state: "done", act: null, note });
  });

  it("is done once the hypothesis has a verdict, though it still has no question", () => {
    const supported = nth(plan.hypotheses, 0);
    const line = checkLine(without({ questions: [] }), {
      kind: "hypothesis_no_question",
      hypothesis_id: supported.id,
      text: supported.text,
      tactic: supported.tactic,
    });

    expect(line).toMatchObject({ state: "done", act: null, note: "It has been supported since." });
  });
});

describe("a check about something gone from the plan", () => {
  it.each([
    [{ kind: "assumption_untested" as const, known_id: "pkn_gone", text: "Gone" }, "It has left the plan."],
    [
      { kind: "hypothesis_no_question" as const, hypothesis_id: "phy_gone", text: "Gone", tactic: "impact" },
      "It has left the plan.",
    ],
    [
      { kind: "requirement_unsupported" as const, requirement_id: "req_gone", position: 6, text: "Gone?" },
      "It is no longer on the list.",
    ],
    [{ kind: "tactic_reports" as const, tactic: "not-a-tactic", reports: 1 }, "It is no longer in the catalog."],
  ])("is gone, with nothing to do (%#)", (check, note) => {
    expect(checkLine(ctx, check)).toMatchObject({ state: "gone", act: null, note });
  });

  it("keeps a requirement's place as it was once it has left the list", () => {
    const line = checkLine(ctx, {
      kind: "requirement_unsupported",
      requirement_id: "req_gone",
      position: 6,
      text: "Gone?",
    });

    expect(line.text).toBe("Nothing on the plan works toward requirement 7, “Gone?”");
  });
});
