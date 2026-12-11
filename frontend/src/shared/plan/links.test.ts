import { describe, expect, it } from "vitest";
import type { PlanInvestigation } from "@shared/types";
import { answered, hypothesis, planList, question, underRequirement, worked } from "../../test/planList";
import {
  investigationChoices,
  investigationName,
  openQuestionChoices,
  questionChoices,
  workedFirst,
  workWords,
} from "./links";

describe("An investigation that works a question", () => {
  it.each([
    { inv: worked(), words: "Open" },
    { inv: worked({ ttp_reports: 1 }), words: "Open · 1 TTP report" },
    { inv: worked({ status: "closed", ttp_reports: 12 }), words: "Closed · 12 TTP reports" },
    { inv: worked({ status: "draft" }), words: "Draft" },
  ])("reads $words", ({ inv, words }) => {
    expect(workWords(inv)).toBe(words);
  });

  it("goes by its number and its title", () => {
    expect(investigationName({ number: 7, title: "Beacon" })).toBe("#7 Beacon");
  });
});

describe("The investigations that work a question", () => {
  it("come with the ones still being worked first, each as they came", () => {
    const [a, b, c, d] = (["closed", "open", "closed", "draft"] as const).map((status) => worked({ status }));

    expect(workedFirst([a!, b!, c!, d!])).toEqual([b, d, a, c]);
  });
});

describe("The investigations to link a question to", () => {
  const inv = (number: number, status: PlanInvestigation["status"]): PlanInvestigation => ({
    id: `inv_${number}`,
    number,
    title: "Beacon",
    status,
  });

  it("lists the open ones first, then the drafts and the closed ones, each as they came", () => {
    const choices = investigationChoices([inv(6, "closed"), inv(5, "open"), inv(4, "draft"), inv(3, "open")]);

    expect(choices.map((c) => [c.label, c.group])).toEqual([
      ["#5 Beacon", "Open"],
      ["#3 Beacon", "Open"],
      ["#4 Beacon", "Draft"],
      ["#6 Beacon", "Closed"],
    ]);
  });
});

describe("The questions to link an investigation to", () => {
  const impact = hypothesis({ tactic: "impact" });
  const access = hypothesis({ tactic: "initial-access" });
  const list = planList({
    hypotheses: [impact, access],
    questions: [
      question({ id: "q_impact", hypothesis_id: impact.id }),
      question({ id: "q_done", hypothesis_id: access.id, ...answered() }),
      question({ id: "q_required", ...underRequirement(1) }),
      question({ id: "q_access_1", hypothesis_id: access.id }),
      question({ id: "q_access_2", hypothesis_id: access.id }),
      question({ id: "q_suggested", hypothesis_id: access.id, state: "suggested" }),
    ],
  });

  it("lists those still to be answered by tactic, in the matrix's order, and the answered ones last", () => {
    expect(questionChoices(list).map((c) => [c.id, c.group])).toEqual([
      ["q_access_1", "Initial access"],
      ["q_access_2", "Initial access"],
      ["q_impact", "Impact"],
      ["q_required", "Asked under a requirement"],
      ["q_done", "Answered"],
    ]);
  });

  it("offers a new investigation those still to be answered, and the one it is started from", () => {
    const open = ["q_access_1", "q_access_2", "q_impact", "q_required"];

    expect(openQuestionChoices(list, "").map((c) => c.id)).toEqual(open);
    expect(openQuestionChoices(list, "q_done").map((c) => c.id)).toEqual([...open, "q_done"]);
  });
});
