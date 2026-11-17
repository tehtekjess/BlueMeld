import { describe, expect, it } from "vitest";
import type { TTPStatus } from "@shared/types";
import { nextSteps, thingsLeft, untaggedValues, type BoardWork, type WorkReport } from "./huntSteps";

/** A board with nothing on it yet. */
function work(o: Partial<BoardWork> = {}): BoardWork {
  return {
    evidence: 0,
    tagged: 0,
    untagged: 0,
    events: 0,
    reports: [],
    hypothesis: false,
    managementSummary: "",
    ...o,
  };
}

function report(status: TTPStatus, o: Partial<WorkReport> = {}): WorkReport {
  return {
    id: `ttp_${status}`,
    key: "BLUE1-T1",
    status,
    blocking_gaps: 0,
    completeness: { required_met: 2, required_total: 5, recommended_met: 0, recommended_total: 0, percent: 40 },
    ...o,
  };
}

const states = (w: BoardWork): string[] => nextSteps(w).steps.map((s) => `${s.key}:${s.state}`);

describe("nextSteps: which step is next", () => {
  it("starts at Collect on an empty board, with Add findings and a nudge to set the hypothesis", () => {
    const out = nextSteps(work());

    expect(states(work())).toEqual(["collect:current", "tag:todo", "timeline:todo", "report:todo", "submit:todo"]);
    expect(out.next).toEqual({ kind: "findings" });
    expect(out.extras).toEqual([{ kind: "hypothesis" }]);
  });

  it("moves to Tag once there is evidence, counting the values on the cards not yet tagged", () => {
    const out = nextSteps(work({ evidence: 1, untagged: 3 }));

    expect(out.steps.map((s) => s.state)).toEqual(["done", "current", "todo", "todo", "todo"]);
    expect(out.next).toEqual({ kind: "tag", untagged: 3 });
  });

  it("moves to Timeline once a value is tagged", () => {
    expect(nextSteps(work({ evidence: 1, tagged: 2 })).next).toEqual({ kind: "events" });
  });

  it("moves to Report once there is an event", () => {
    expect(nextSteps(work({ evidence: 1, tagged: 2, events: 1 })).next).toEqual({ kind: "report" });
  });

  it("counts a withdrawn report as no report", () => {
    const out = nextSteps(work({ evidence: 1, tagged: 1, events: 1, reports: [report("withdrawn")] }));

    expect(out.next).toEqual({ kind: "report" });
  });

  it("asks to finish the first draft, with the things left on it", () => {
    const draft = report("draft", { id: "ttp_a", key: "BLUE1-T2" });
    const out = nextSteps(work({ evidence: 1, tagged: 1, events: 1, reports: [report("accepted"), draft] }));

    expect(out.steps.map((s) => s.state)).toEqual(["done", "done", "done", "done", "current"]);
    expect(out.next).toEqual({ kind: "finish", report: { id: "ttp_a", key: "BLUE1-T2" }, left: 3 });
  });

  it("asks to answer a returned report before finishing a draft", () => {
    const returned = report("returned", { id: "ttp_r", key: "BLUE1-T3" });
    const out = nextSteps(work({ evidence: 1, tagged: 1, events: 1, reports: [report("draft"), returned] }));

    expect(out.next).toEqual({ kind: "answer", report: { id: "ttp_r", key: "BLUE1-T3" } });
  });

  it("says every step is done once no draft is left", () => {
    const out = nextSteps(
      work({ evidence: 1, tagged: 1, events: 1, reports: [report("submitted")], hypothesis: true }),
    );

    expect(out.steps.every((s) => s.state === "done")).toBe(true);
    expect(out.next).toEqual({ kind: "done" });
    expect(out.extras).toEqual([]);
  });

  it("still shows a later step done when an earlier one is not", () => {
    expect(states(work({ events: 2 }))).toEqual([
      "collect:current",
      "tag:todo",
      "timeline:done",
      "report:todo",
      "submit:todo",
    ]);
  });
});

describe("nextSteps: the gentle extras", () => {
  it("stops nudging for a hypothesis once a report exists", () => {
    const out = nextSteps(work({ evidence: 1, tagged: 1, events: 1, reports: [report("draft")] }));

    expect(out.extras).toEqual([]);
  });

  it.each<TTPStatus>(["with_management", "accepted"])(
    "asks for the summary for Management once a report is %s and the summary is blank",
    (status) => {
      const out = nextSteps(
        work({
          evidence: 1,
          tagged: 1,
          events: 1,
          reports: [report(status)],
          hypothesis: true,
          managementSummary: " ",
        }),
      );

      expect(out.extras).toEqual([{ kind: "summary" }]);
    },
  );

  it("does not ask for the summary when it is written", () => {
    const out = nextSteps(
      work({ evidence: 1, reports: [report("accepted")], hypothesis: true, managementSummary: "A phish." }),
    );

    expect(out.extras).toEqual([]);
  });
});

describe("thingsLeft", () => {
  it("counts the required items not met", () => {
    expect(thingsLeft(report("draft"))).toBe(3);
  });

  it("counts the blocking gaps when they are more", () => {
    expect(thingsLeft(report("draft", { blocking_gaps: 4 }))).toBe(4);
  });

  it("counts the blocking gaps when the report has no completeness", () => {
    expect(thingsLeft(report("draft", { completeness: undefined, blocking_gaps: 2 }))).toBe(2);
  });

  it("is 0 for a complete report", () => {
    const complete = { required_met: 5, required_total: 5, recommended_met: 0, recommended_total: 0, percent: 100 };

    expect(thingsLeft(report("draft", { completeness: complete, blocking_gaps: undefined }))).toBe(0);
  });
});

describe("untaggedValues", () => {
  const chip = (value: string, confirmed: boolean, type = "ip") => ({ type, value, confirmed });

  it("counts each value found on the cards but not tagged, once", () => {
    const cards = [
      { kind: "note", chips: [chip("10.0.0.1", false), chip("10.0.0.2", true)] },
      { kind: "excerpt", chips: [chip("10.0.0.1", false), chip("evil.example", false, "domain")] },
    ];

    expect(untaggedValues(cards)).toBe(2);
  });

  it("does not count a value tagged on another card", () => {
    const cards = [
      { kind: "note", chips: [chip("10.0.0.1", false)] },
      { kind: "note", chips: [chip("10.0.0.1", true)] },
    ];

    expect(untaggedValues(cards)).toBe(0);
  });

  it("does not count a value only a check names: it found nothing, so it is nothing to tag", () => {
    const cards = [
      { kind: "check", chips: [chip("10.0.0.1", false)] },
      { kind: "note", chips: [chip("10.0.0.2", false)] },
    ];

    expect(untaggedValues(cards)).toBe(1);
  });

  it("is 0 with no cards", () => {
    expect(untaggedValues([])).toBe(0);
  });
});
