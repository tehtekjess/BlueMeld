// The coach's checks as the panel words them (SPEC 5), and what each lets the reader do from the panel.
import { describe, expect, it } from "vitest";
import type { PlanKnown, PlanList, PlanRequirement } from "@shared/types";
import list from "../../test/fixtures/api/workspace-plan-list.json";
import top from "../../test/fixtures/api/workspace-plan.json";
import requirements from "../../test/fixtures/api/workspace-plan-requirements.json";
import { nth } from "../../test/render";
import { checkLine, type CheckContext } from "./coachChecks";

const ctx: CheckContext = {
  list: list as unknown as PlanList,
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

describe("checkLine", () => {
  it("words a tactic with reports, by its name and count, and offers a hypothesis under it", () => {
    const line = checkLine(ctx, { kind: "tactic_reports", tactic: "credential-access", reports: 2 });

    expect(line.text).toBe("Credential access has 2 TTP reports and no hypothesis.");
    expect(line.read).toBe("The TTP reports under Credential access");
    expect(line.act).toEqual({
      label: "Suggest a hypothesis",
      dialog: { kind: "hypothesis", tactic: "credential-access" },
    });
  });

  it("words a tactic marked not expected that has a report", () => {
    const line = checkLine(ctx, { kind: "tactic_not_expected_reports", tactic: "impact", reports: 1 });

    expect(line.text).toBe("Impact is marked as not expected, and has 1 TTP report.");
    expect(line.read).toBe("The TTP reports under Impact, and why it isn't expected");
  });

  it("offers to turn an untested assumption into a question, unless it has one waiting or is ruled out", () => {
    const [untested, tested, ruledOut] = [0, 2, 3].map((i) => nth(top.assumptions, i));
    const of = (a: { id: string; text: string } | undefined) =>
      checkLine(ctx, { kind: "assumption_untested", known_id: a?.id ?? "", text: a?.text ?? "" });

    expect(of(untested).act?.dialog).toEqual({ kind: "question", tests: untested });
    expect(of(tested)).toMatchObject({ act: null, note: "A question that tests it waits for approval." });
    expect(of(ruledOut)).toMatchObject({ act: null, note: "It has been ruled out since." });
  });

  it("words a requirement by its place on the list now, with the organization's name for Management", () => {
    const r = nth(requirements.requirements, 3);
    const line = checkLine(ctx, { kind: "requirement_unsupported", requirement_id: r.id, position: 0, text: r.text });

    expect(line.text).toBe(`Nothing on the plan works toward requirement 4, “${r.text}”`);
    expect(line.read).toBe("What Management needs to know, and what sits under it");
    expect(line.act?.dialog).toEqual({ kind: "hypothesis", requirement: r.id });
  });

  it("keeps a requirement's place as it was once it has left the list, with nothing to do", () => {
    const line = checkLine(ctx, {
      kind: "requirement_unsupported",
      requirement_id: "req_gone",
      position: 6,
      text: "Gone?",
    });

    expect(line).toMatchObject({ text: "Nothing on the plan works toward requirement 7, “Gone?”", act: null });
    expect(line.note).toBe("It is no longer on the list.");
  });

  it("offers nothing, and says nothing, until the plan has loaded", () => {
    const lines = [
      checkLine(unloaded, { kind: "tactic_reports", tactic: "execution", reports: 1 }),
      checkLine(unloaded, { kind: "assumption_untested", known_id: "pkn_1", text: "A" }),
      checkLine(unloaded, { kind: "hypothesis_no_question", hypothesis_id: "phy_1", text: "B", tactic: "execution" }),
      checkLine(unloaded, { kind: "requirement_unsupported", requirement_id: "req_1", position: 0, text: "C" }),
    ];

    expect(lines.map((l) => [l.act, l.note])).toEqual([
      [null, null],
      [null, null],
      [null, null],
      [null, null],
    ]);
    expect(nth(lines, 3).read).toBe("What Leads needs to know, and what sits under it");
  });
});
