import { describe, expect, it } from "vitest";
import type { Investigation } from "@shared/types";
import investigations from "../../../test/fixtures/api/workspace-investigations.json";
import { filterInvestigations, matchesStatus, statusCounts, techniquesOf, type ListFilterValues } from "./listFilters";

const rows = investigations as unknown as Investigation[];
const byNumber = (n: number): Investigation => {
  const i = rows.find((r) => r.number === n);
  if (!i) throw new Error(`No investigation #${n}`);
  return i;
};
const NONE: ListFilterValues = { status: "", text: "", technique: "", from: "", to: "" };
const numbers = (f: Partial<ListFilterValues>, list: readonly Investigation[] = rows) =>
  filterInvestigations(list, { ...NONE, ...f }).map((i) => i.number);

const b1 = byNumber(1); // 6 TTP reports, 2 in review; a hypothesis and a summary
const b2 = byNumber(2); // one draft TTP report; a hypothesis
const b4 = byNumber(4); // one in review; a summary
const b5 = byNumber(5); // no TTP reports
const closed = { ...b5, raw_status: "closed" as const };
const draft = { ...b5, raw_status: "draft" as const };
const returned = { ...b2, ttp_counts: { ...b2.ttp_counts!, returned: 1 } };

describe("investigation status filter", () => {
  it.each<[string, Investigation, ListFilterValues["status"], boolean]>([
    ["All lets every board through", closed, "", true],
    ["Open matches an open board", b5, "open", true],
    ["Open leaves out a closed board", closed, "open", false],
    ["Closed matches a closed board", closed, "closed", true],
    ["Draft matches a draft board", draft, "draft", true],
    ["Under review matches a board with a report in review", b4, "under_review", true],
    ["Under review leaves out a board with only a draft report", b2, "under_review", false],
    ["Under review leaves out a board without counts", { ...b5, ttp_counts: undefined }, "under_review", false],
    ["Returned matches a board with a returned report", returned, "returned", true],
    ["Returned leaves out a board without counts", { ...b5, ttp_counts: undefined }, "returned", false],
  ])("%s", (_case, i, status, expected) => {
    expect(matchesStatus(i, status)).toBe(expected);
  });
});

describe("an investigation's techniques", () => {
  it.each([
    ["from its TTP reports", b4, b4.ttp_counts!.techniques],
    ["from the row when there are no counts", { ...b4, ttp_counts: undefined }, b4.techniques],
    ["none at all", { ...b4, ttp_counts: undefined, techniques: undefined }, []],
  ])("come %s", (_case, i, expected) => {
    expect(techniquesOf(i)).toEqual(expected);
  });
});

describe("filtering the investigation list", () => {
  it("shows every row with no filter", () => {
    expect(numbers({})).toEqual(rows.map((r) => r.number));
  });

  it.each([
    ["part of a title, in any case", "KERBEROAST", [4]],
    ["words of a hypothesis", (b2.hypothesis ?? "").slice(0, 20).toLowerCase(), [2]],
    ["words of a summary", b4.summary.slice(0, 18), [4]],
    ["a number with #", "#3", [3]],
    ["a bare number, and the same digit in any text", "5", [5, 1]],
    ["text nothing has", "zzz-no-such-thing", []],
  ])("finds %s", (_case, text, expected) => {
    expect(numbers({ text })).toEqual(expected);
  });

  it.each([
    ["a technique, in any case", "t1558.003", [4]],
    ["the start of a technique", "T1110", [3]],
    ["a parent technique shared by sub-techniques", "T1", [2, 4, 3, 1]],
    ["blank space as no filter", "  ", [5, 2, 4, 3, 1]],
    ["a technique no report names", "T9999", []],
  ])("filters by %s", (_case, technique, expected) => {
    expect(numbers({ technique })).toEqual(expected);
  });

  it.each([
    ["from its opening day keeps it", { from: b1.opened_at.slice(0, 10) }, true],
    ["from a later day drops it", { from: "2099-01-01" }, false],
    ["to its opening day keeps it, to the day's last second", { to: b1.opened_at.slice(0, 10) }, true],
    ["to an earlier day drops it", { to: "2026-01-01" }, false],
  ])("filtering by opening date %s", (_case, range, kept) => {
    expect(numbers(range).includes(b1.number)).toBe(kept);
  });

  it("combines the filters", () => {
    expect(numbers({ status: "under_review", technique: "T1110" })).toEqual([3]);
  });
});

describe("status counts", () => {
  it("counts the boards each status would show, without All", () => {
    expect(statusCounts(rows)).toEqual({ open: 5, under_review: 3 });
  });

  it("counts closed, draft and returned boards", () => {
    expect(statusCounts([closed, draft, returned])).toEqual({ closed: 1, draft: 1, open: 1, returned: 1 });
  });

  it("counts nothing for no boards", () => {
    expect(statusCounts([])).toEqual({});
  });
});
