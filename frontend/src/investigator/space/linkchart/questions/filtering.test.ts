import { describe, expect, it } from "vitest";
import type { Question } from "@shared/types";
import { nth } from "../../../../test/render";
import people from "../../../../test/fixtures/api/workspace-question-people.json";
import { boardNo, campaignOf, me, recordedChart, recordedQuestions, withCampaign } from "../chartTestKit";
import {
  anchorKey,
  anchorOptions,
  anchorSelection,
  countByStatus,
  filterQuestions,
  type ForFilter,
  type StatusFilter,
} from "./filtering";

const answeredForIntel = nth(recordedQuestions, 0);
const openForTeam = nth(recordedQuestions, 1);
const openForAlice = nth(recordedQuestions, 2);
const openFromIntel = nth(recordedQuestions, 3);
const lee = me.user.id;
const alice = nth(people.people, 0).id;
const ids = (qs: readonly Question[]) => qs.map((q) => q.id);

describe("filtering the questions", () => {
  it.each<[string, { status: StatusFilter; forWhom: ForFilter; userId: string }, readonly Question[]]>([
    [
      "open ones for anyone",
      { status: "open", forWhom: "all", userId: lee },
      [openForTeam, openForAlice, openFromIntel],
    ],
    ["answered ones", { status: "answered", forWhom: "all", userId: lee }, [answeredForIntel]],
    ["ones nobody could answer: none", { status: "cant", forWhom: "all", userId: lee }, []],
    ["every status", { status: "all", forWhom: "all", userId: lee }, recordedQuestions],
    [
      "those for Alice or her team",
      { status: "all", forWhom: "me", userId: alice },
      [openForTeam, openForAlice, openFromIntel],
    ],
    [
      "those for Lee or his team (not Alice's)",
      { status: "all", forWhom: "me", userId: lee },
      [openForTeam, openFromIntel],
    ],
    ["those for everyone in the team", { status: "all", forWhom: "team", userId: lee }, [openForTeam, openFromIntel]],
    ["those for the Intel cell", { status: "all", forWhom: "intel", userId: lee }, [answeredForIntel]],
    ["open ones for the Intel cell: none", { status: "open", forWhom: "intel", userId: lee }, []],
  ])("lets through %s", (_case, filters, expected) => {
    expect(ids(filterQuestions(recordedQuestions, { ...filters, anchor: "" }))).toEqual(ids(expected));
  });

  it("keeps only the questions about one anchor", () => {
    const anchor = anchorKey(openForTeam);

    expect(ids(filterQuestions(recordedQuestions, { status: "all", forWhom: "all", anchor, userId: lee }))).toEqual([
      openForTeam.id,
    ]);
  });

  it("finds nothing about an anchor nobody asked about", () => {
    const anchor = `investigation:${boardNo(recordedChart(), 5).id}`;

    expect(filterQuestions(recordedQuestions, { status: "all", forWhom: "all", anchor, userId: lee })).toEqual([]);
  });
});

describe("question counts", () => {
  it.each([
    ["the recorded questions", recordedQuestions, { open: 3, answered: 1, cant: 0 }],
    ["no questions", [], { open: 0, answered: 0, cant: 0 }],
    ["one nobody could answer", [{ ...answeredForIntel, status: "cant" as const }], { open: 0, answered: 0, cant: 1 }],
  ])("counts %s by status", (_case, qs, expected) => {
    expect(countByStatus(qs)).toEqual(expected);
  });
});

describe("what a question can be about", () => {
  it("offers open campaigns, then boards, then observables", () => {
    const data = recordedChart();
    const c = campaignOf(data);

    const options = anchorOptions(data);

    expect(options[0]).toEqual([`campaign:${c.id}`, `Campaign: ${c.name}`]);
    expect(options[1]).toEqual([`investigation:${boardNo(data, 1).id}`, `#1 ${boardNo(data, 1).title}`]);
    expect(options.at(-1)).toEqual([
      `observable:${nth(data.observables, -1).id}`,
      `${nth(data.observables, -1).type} ${nth(data.observables, -1).value}`,
    ]);
    expect(options).toHaveLength(1 + data.boards.length + data.observables.length);
  });

  it("leaves out a closed campaign", () => {
    const data = withCampaign(recordedChart(), { status: "closed" });

    expect(anchorOptions(data).map(([key]) => key)).not.toContain(`campaign:${campaignOf(data).id}`);
  });

  it("offers nothing on an empty chart", () => {
    const data = { ...recordedChart(), boards: [], observables: [], campaigns: [] };

    expect(anchorOptions(data)).toEqual([]);
  });
});

describe("a question's anchor on the chart", () => {
  it.each([
    ["a board", openForTeam, "board"],
    ["an observable", answeredForIntel, "observable"],
    ["a campaign's group", openForAlice, "group"],
  ])("selects %s", (_case, q, kind) => {
    expect(anchorSelection(q)).toEqual({ kind, id: q.anchor.id });
  });

  it("keys an anchor by its kind and id", () => {
    expect(anchorKey(openForTeam)).toBe(`investigation:${openForTeam.anchor.id}`);
  });
});
