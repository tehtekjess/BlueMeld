// What the read-only mind map shows, worked out from a team's chart: the named campaigns, the other
// connected groups, and the boards on their own, each board with the links people set to its others.
import type { Campaign, ChartBoard, ChartData, ChartLink, ChartObservable } from "@shared/types";

/** A link a person set between two boards, as one of them sees it. */
export interface BoardLinkView {
  id: number;
  /** How it reads: "same campaign as" or "related to". */
  relation: string;
  other: ChartBoard;
  note: string;
}

/** A board on the mind map, with the links people set to the team's other boards. */
export interface MindMapBoard {
  board: ChartBoard;
  links: BoardLinkView[];
}

/** A connected group of two or more boards, with the observables that join them. */
export interface MindMapGroup {
  id: string;
  /** The campaign the team named the group; null for an unnamed group. */
  campaign: Campaign | null;
  /** Whether its campaign is closed. */
  closed: boolean;
  boards: MindMapBoard[];
  observables: ChartObservable[];
}

/** A group the team named as a campaign. */
export type CampaignGroup = MindMapGroup & { campaign: Campaign };

/** The mind map in the order it shows meaning: campaigns, then other groups, then lone boards. */
export interface MindMapParts {
  campaigns: CampaignGroup[];
  groups: MindMapGroup[];
  loose: MindMapBoard[];
}

/** Where a campaign's theory comes from, as the mind map names it: the team's or the Intel cell's own, or drafted. */
export type TheorySource = string;

/** A campaign's theory as the team sees it, and where it comes from. */
export interface CampaignTheory {
  text: string;
  source: TheorySource;
}

/** The chart's groups, campaigns, boards and links, arranged for reading. */
export function readMindMap(chart: ChartData): MindMapParts {
  const boards = new Map(chart.boards.map((b) => [b.id, b]));
  const observables = new Map(chart.observables.map((o) => [o.id, o]));
  const campaigns = new Map(chart.campaigns.map((c) => [c.id, c]));
  const withLinks = (board: ChartBoard): MindMapBoard => ({ board, links: boardLinks(board.id, chart.links, boards) });
  const groups: MindMapGroup[] = chart.groups.map((g) => ({
    id: g.id,
    campaign: campaigns.get(g.campaign_id ?? "") ?? null,
    closed: g.closed,
    boards: pick(g.board_ids, boards).map(withLinks),
    observables: pick(g.observable_ids, observables),
  }));
  const grouped = new Set(chart.groups.flatMap((g) => g.board_ids));
  return {
    campaigns: groups.filter((g): g is CampaignGroup => g.campaign !== null),
    groups: groups.filter((g) => g.campaign === null),
    loose: chart.boards.filter((b) => !grouped.has(b.id)).map(withLinks),
  };
}

/** The theory the team's mind map shows for a campaign: the team's own, or the draft from the boards (an
 * outline when the organization allows no model). Null when there is none yet, or a draft is being written. */
export function campaignTheory(c: Campaign, intelLabel = "Intel cell"): CampaignTheory | null {
  if (c.theory_mode === "own") {
    const source = c.theory_by?.cell === "intel" ? `The ${intelLabel}'s theory` : "The team's theory";
    return c.theory_text.trim() ? { text: c.theory_text, source } : null;
  }
  if (c.draft.pending || !c.draft.text.trim()) return null;
  return {
    text: c.draft.text,
    source: c.draft.source === "outline" ? "Outline from the boards" : "Drafted from the boards",
  };
}

/** How a person's link between two boards reads. */
function linkRelation(relation: string): string {
  return relation === "same_campaign" ? "same campaign as" : "related to";
}

/** The items with these ids, in the ids' order; ids the chart does not carry are left out. */
function pick<T>(ids: readonly string[], byId: ReadonlyMap<string, T>): T[] {
  return ids.flatMap((id) => {
    const item = byId.get(id);
    return item === undefined ? [] : [item];
  });
}

/** The links from or to board `id` whose other board is on the chart. */
function boardLinks(id: string, links: readonly ChartLink[], boards: ReadonlyMap<string, ChartBoard>): BoardLinkView[] {
  return links.flatMap((l) => {
    if (l.from !== id && l.to !== id) return [];
    const other = boards.get(l.from === id ? l.to : l.from);
    return other ? [{ id: l.id, relation: linkRelation(l.relation), other, note: l.note }] : [];
  });
}
