import { describe, expect, it } from "vitest";
import { nth } from "../../test/render";
import chartSample from "../../test/fixtures/api/workspace-chart.json";
import type { Campaign, ChartData } from "@shared/types";
import { campaignTheory, readMindMap } from "./model";

const chart = chartSample as unknown as ChartData;
const campaign = nth(chart.campaigns, 0);
const named = chart.groups.find((g) => g.campaign_id === campaign.id)!;
const unnamed = chart.groups.find((g) => g.campaign_id === null)!;
const link = nth(chart.links, 0);
const ids = (boards: readonly { board: { id: string } }[]) => boards.map((b) => b.board.id);

describe("readMindMap", () => {
  it("puts the named group under campaigns and the unnamed one under groups, with their boards and observables", () => {
    const parts = readMindMap(chart);

    expect(parts.campaigns.map((g) => g.campaign.id)).toEqual([campaign.id]);
    expect(ids(nth(parts.campaigns, 0).boards)).toEqual(named.board_ids);
    expect(nth(parts.campaigns, 0).observables.map((o) => o.id)).toEqual(named.observable_ids);
    expect(parts.groups.map((g) => g.id)).toEqual([unnamed.id]);
    expect(ids(nth(parts.groups, 0).boards)).toEqual(unnamed.board_ids);
    expect(parts.loose).toEqual([]);
  });

  it("lists the boards in no group on their own, in the chart's order", () => {
    const parts = readMindMap({ ...chart, groups: [named] });

    expect(ids(parts.loose)).toEqual(unnamed.board_ids);
    expect(parts.groups).toEqual([]);
  });

  it("shows a person's link on both boards, each naming the other", () => {
    const boards = nth(readMindMap(chart).campaigns, 0).boards;
    const linksOf = (id: string) =>
      (boards.find((b) => b.board.id === id)?.links ?? []).map((l) => [l.relation, l.other.id, l.note]);

    expect(linksOf(link.from)).toEqual([["same campaign as", link.to, link.note]]);
    expect(linksOf(link.to)).toEqual([["same campaign as", link.from, link.note]]);
  });

  it("reads any other relation as 'related to', and leaves out a link to a board the chart does not carry", () => {
    const links = [
      { ...link, relation: "related" },
      { ...link, id: link.id + 1, to: "inv_not_on_the_chart" },
    ];

    const boards = nth(readMindMap({ ...chart, links }).campaigns, 0).boards;

    expect(boards.find((b) => b.board.id === link.from)?.links.map((l) => l.relation)).toEqual(["related to"]);
  });

  it("treats a group whose campaign the chart does not carry as unnamed", () => {
    const parts = readMindMap({ ...chart, campaigns: [] });

    expect(parts.campaigns).toEqual([]);
    expect(parts.groups.map((g) => g.id)).toEqual([named.id, unnamed.id]);
  });
});

describe("campaignTheory", () => {
  const draft = (o: Partial<Campaign["draft"]>): Campaign["draft"] => ({ ...campaign.draft, ...o });

  it.each<[string, Partial<Campaign>, ReturnType<typeof campaignTheory>]>([
    [
      "the team's theory",
      { theory_mode: "own", theory_text: "Same actor" },
      { text: "Same actor", source: "The team's theory" },
    ],
    ["an empty theory of the team's", { theory_mode: "own", theory_text: "  " }, null],
    [
      "the assistant's draft",
      { theory_mode: "ai", draft: draft({ text: "Phish, then HR", source: "model" }) },
      { text: "Phish, then HR", source: "Drafted from the boards" },
    ],
    [
      "an outline",
      { theory_mode: "ai", draft: draft({ text: "3 boards", source: "outline" }) },
      { text: "3 boards", source: "Outline from the boards" },
    ],
    ["a draft being written", { theory_mode: "ai", draft: draft({ text: "Old draft", pending: true }) }, null],
    ["no draft yet", { theory_mode: "ai", draft: draft({ text: "" }) }, null],
  ])("shows %s", (_case, over, expected) => {
    expect(campaignTheory({ ...campaign, ...over })).toEqual(expected);
  });
});
