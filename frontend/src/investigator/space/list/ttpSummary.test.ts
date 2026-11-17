import { describe, expect, it } from "vitest";
import type { TtpCounts } from "@shared/types";
import { ttpSummary } from "./ttpSummary";

const counts = (o: Partial<TtpCounts>): TtpCounts => ({
  accepted: 0,
  draft: 0,
  returned: 0,
  under_review: 0,
  total: 0,
  techniques: [],
  ...o,
});

describe("TTP report summary", () => {
  it.each([
    ["no counts", undefined],
    ["no reports", counts({})],
  ])("is empty with %s", (_case, c) => {
    expect(ttpSummary(c)).toBeNull();
  });

  it.each([
    ["one draft", counts({ draft: 1, total: 1 }), "1 draft", ""],
    ["all accepted", counts({ accepted: 4, total: 4 }), "4 accepted", "ok"],
    ["some in review", counts({ accepted: 4, under_review: 2, total: 6 }), "2 in review · 4 accepted", "intel"],
    [
      "one returned, which wins the tone",
      counts({ returned: 1, under_review: 1, total: 2 }),
      "1 returned · 1 in review",
      "warn",
    ],
    [
      "every kind, in pipeline order",
      counts({ returned: 1, draft: 2, under_review: 3, accepted: 4, total: 10 }),
      "1 returned · 2 draft · 3 in review · 4 accepted",
      "warn",
    ],
    ["a total in no listed state (withdrawn)", counts({ total: 2 }), "2", ""],
  ])("reads %s", (_case, c, text, tone) => {
    expect(ttpSummary(c)).toEqual({ text, tone });
  });
});
