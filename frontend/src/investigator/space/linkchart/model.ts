// What the link chart draws, from the chart data and the viewer's settings: the working set
// (open boards and open campaigns) or everything, collapsed groups, focus on one item, and a
// size budget that collapses the largest groups when the chart gets crowded (never a small one:
// folding it would hide more than it saves). Pure functions, so they are easy to test; the
// canvas (LinkChart.ts) only draws the result.

import type {
  Campaign,
  ChartBoard,
  ChartData,
  ChartGroup,
  ChartLink,
  ChartObservable,
  ChartSuggestion,
} from "@shared/types";

export type Scope = "working" | "all";

export interface ViewSettings {
  scope: Scope;
  collapsed: Set<string>; // group ids the viewer collapsed
  expanded?: Set<string>; // group ids the viewer expanded: the size budget leaves them open
  focus: { kind: "board" | "observable" | "group"; id: string } | null;
  showSuggestions: boolean;
  newSince: string | null; // highlight what appeared after this time
  budget: number; // above this many nodes, the largest groups collapse (those of at least MIN_FOLD_MEMBERS)
}

export type NodeKind = "board" | "observable" | "group";

/** Open and total questions about one thing. */
export interface QuestionCount {
  open: number;
  total: number;
}

export interface VNode {
  id: string;
  kind: NodeKind;
  board?: ChartBoard;
  obs?: ChartObservable;
  group?: VGroup; // a collapsed group
  groupId: string | null; // the group this node belongs to (expanded groups)
  isNew: boolean;
  questions: QuestionCount;
}

export interface VEdge {
  id: string;
  a: string;
  b: string;
  kind: "obs" | "rel" | "link" | "sugg";
  label: string;
  note?: string;
  isNew?: boolean;
  suggestion?: ChartSuggestion;
  link?: ChartLink;
}

export interface VGroup {
  id: string;
  data: ChartGroup;
  campaign: Campaign | null;
  name: string;
  closed: boolean;
  newActivity: boolean;
  collapsed: boolean;
  members: string[]; // node ids drawn inside the outline (expanded groups)
  boards: number;
  observables: number;
  questions: QuestionCount;
}

export interface ChartView {
  nodes: VNode[];
  edges: VEdge[];
  groups: VGroup[];
  trimmed: { boards: ChartBoard[]; groups: VGroup[] };
  autoCollapsed: string[];
  focusHidden: number;
}

type Focus = NonNullable<ViewSettings["focus"]>;

/** What the view is built from: lookups over the data, shared by the steps below. */
interface Lookup {
  campaigns: Map<string, Campaign>;
  groupOf: Map<string, string>;
  questions: (key: string) => QuestionCount;
  isNew: (t: string | null | undefined) => boolean;
}

/** The view as it is being built; each step narrows it. */
interface Draft {
  nodes: VNode[];
  edges: VEdge[];
  groups: VGroup[];
}

const NO_Q: QuestionCount = { open: 0, total: 0 };
/** Focus keeps what is within this many steps of the focused item. */
const FOCUS_STEPS = 2;
/** An expanded group with fewer members left in focus is not outlined. */
const MIN_GROUP_MEMBERS = 2;
/** The size budget folds only groups of at least this many boards and observables: a smaller one
 * would hide what it is to save only a few items. */
export const MIN_FOLD_MEMBERS = 8;

export function groupName(g: ChartGroup, campaigns: Map<string, Campaign>): string {
  const c = g.campaign_id ? campaigns.get(g.campaign_id) : null;
  return c ? c.name : "Unnamed group";
}

/** How a person's link between two boards reads: "same campaign" or "related". */
export function linkRelationLabel(relation: string): string {
  return relation === "same_campaign" ? "same campaign" : "related";
}

/** The nodes, lines and groups to draw for `data` under the viewer's settings `s`. */
export function buildView(data: ChartData, s: ViewSettings): ChartView {
  const lookup = lookupFor(data, s);
  const draft: Draft = {
    nodes: baseNodes(data, lookup),
    edges: baseEdges(data, s, lookup),
    groups: baseGroups(data, lookup),
  };
  const trimmed = trimToWorkingSet(draft, data, s, lookup.groupOf);
  collapseChosen(draft, s);
  // focus first: what it leaves is what the budget weighs, so a focus is rarely crowded
  const focusHidden = s.focus ? applyFocus(draft, s.focus) : pruneMembers(draft);
  const autoCollapsed = collapseToBudget(draft, s);
  return { nodes: draft.nodes, edges: draft.edges, groups: draft.groups, trimmed, autoCollapsed, focusHidden };
}

function lookupFor(data: ChartData, s: ViewSettings): Lookup {
  const groupOf = new Map<string, string>();
  for (const g of data.groups) for (const id of [...g.board_ids, ...g.observable_ids]) groupOf.set(id, g.id);
  return {
    campaigns: new Map(data.campaigns.map((c) => [c.id, c])),
    groupOf,
    questions: (key) => data.questions[key] ?? NO_Q,
    isNew: (t) => !!(s.newSince && t && t > s.newSince),
  };
}

function baseNodes(data: ChartData, { groupOf, isNew, questions }: Lookup): VNode[] {
  return [
    ...data.boards.map((b) => ({
      id: b.id,
      kind: "board" as const,
      board: b,
      groupId: groupOf.get(b.id) || null,
      isNew: isNew(b.opened_at),
      questions: questions(`investigation:${b.id}`),
    })),
    ...data.observables.map((o) => ({
      id: o.id,
      kind: "observable" as const,
      obs: o,
      groupId: groupOf.get(o.id) || null,
      isNew: isNew(o.first_seen),
      questions: questions(`observable:${o.id}`),
    })),
  ];
}

function baseEdges(data: ChartData, s: ViewSettings, { isNew }: Lookup): VEdge[] {
  return [
    ...data.edges.map((e) => ({
      id: `e:${e.board}:${e.observable}`,
      a: e.board,
      b: e.observable,
      kind: "obs" as const,
      label: e.role,
      isNew: isNew(e.since),
    })),
    ...data.relations.map((r) => ({
      id: `r:${r.from}:${r.to}:${r.verb}`,
      a: r.from,
      b: r.to,
      kind: "rel" as const,
      label: r.label,
    })),
    ...data.links.map((l) => ({
      id: `l:${l.id}`,
      a: l.from,
      b: l.to,
      kind: "link" as const,
      label: linkRelationLabel(l.relation),
      note: l.note,
      link: l,
      isNew: isNew(l.since),
    })),
    ...(s.showSuggestions ? data.suggestions.map(suggestionEdge) : []),
  ];
}

function suggestionEdge(x: ChartSuggestion): VEdge {
  return { id: x.id, a: x.investigation_id, b: x.observable_id, kind: "sugg", label: "suggested", suggestion: x };
}

function baseGroups(data: ChartData, { campaigns, questions }: Lookup): VGroup[] {
  return data.groups.map((g) => {
    const c = g.campaign_id ? (campaigns.get(g.campaign_id) ?? null) : null;
    return {
      id: g.id,
      data: g,
      campaign: c,
      name: groupName(g, campaigns),
      closed: g.closed,
      newActivity: g.closed && g.new_since_closed.length > 0,
      collapsed: false,
      members: [...g.board_ids, ...g.observable_ids],
      boards: g.board_ids.length,
      observables: g.observable_ids.length,
      questions: c ? questions(`campaign:${c.id}`) : NO_Q,
    };
  });
}

function drop(draft: Draft, hide: Set<string>): void {
  draft.nodes = draft.nodes.filter((n) => !hide.has(n.id));
  draft.edges = draft.edges.filter((e) => !hide.has(e.a) && !hide.has(e.b));
}

/** The working set leaves out closed boards that link to nothing, and closed campaigns without new activity. */
function trimToWorkingSet(
  draft: Draft,
  data: ChartData,
  s: ViewSettings,
  groupOf: Map<string, string>,
): ChartView["trimmed"] {
  const trimmed: ChartView["trimmed"] = { boards: [], groups: [] };
  if (s.scope !== "working") return trimmed;
  trimmed.boards = data.boards.filter(
    (b) => b.status === "closed" && !groupOf.has(b.id) && !data.suggestions.some((x) => x.investigation_id === b.id),
  );
  trimmed.groups = draft.groups.filter((g) => g.closed && !g.newActivity);
  const hide = new Set<string>(trimmed.boards.map((b) => b.id));
  for (const g of trimmed.groups) g.members.forEach((id) => hide.add(id));
  drop(draft, hide);
  draft.groups = draft.groups.filter((g) => !trimmed.groups.includes(g));
  return trimmed;
}

/** A line with one end inside a collapsed group now ends at the group. */
function rewire(e: VEdge, members: Set<string>, groupId: string): VEdge {
  if (members.has(e.a)) return { ...e, a: groupId };
  if (members.has(e.b)) return { ...e, b: groupId };
  return e;
}

/** Replaces a group's members with one node; lines inside the group go. */
function collapse(draft: Draft, g: VGroup): void {
  const members = new Set(g.members);
  draft.nodes = draft.nodes.filter((n) => !members.has(n.id));
  draft.edges = draft.edges.filter((e) => !(members.has(e.a) && members.has(e.b))).map((e) => rewire(e, members, g.id));
  draft.nodes.push({ id: g.id, kind: "group", group: g, groupId: null, isNew: g.newActivity, questions: g.questions });
  g.collapsed = true;
}

/** Collapses closed groups and the ones the viewer collapsed. */
function collapseChosen(draft: Draft, s: ViewSettings): void {
  for (const g of draft.groups) if (g.closed || s.collapsed.has(g.id)) collapse(draft, g);
}

/**
 * Over the size budget, collapses the largest groups: never one the viewer expanded, nor one of
 * fewer than MIN_FOLD_MEMBERS members. Returns the groups it collapsed.
 */
function collapseToBudget(draft: Draft, s: ViewSettings): string[] {
  const autoCollapsed: string[] = [];
  if (draft.nodes.length <= s.budget) return autoCollapsed;
  const open = draft.groups
    .filter((g) => !g.collapsed && !s.expanded?.has(g.id) && g.members.length >= MIN_FOLD_MEMBERS)
    .sort((a, b) => b.members.length - a.members.length);
  for (const g of open) {
    if (draft.nodes.length <= s.budget) break;
    collapse(draft, g);
    autoCollapsed.push(g.id);
  }
  return autoCollapsed;
}

function adjacency(edges: readonly VEdge[]): Map<string, Set<string>> {
  const adj = new Map<string, Set<string>>();
  const link = (a: string, b: string): void => {
    const next = adj.get(a) ?? new Set<string>();
    next.add(b);
    adj.set(a, next);
  };
  for (const e of edges) {
    link(e.a, e.b);
    link(e.b, e.a);
  }
  return adj;
}

/** Where focus starts: the item (or the collapsed group it is folded into), or the members of a group that are still drawn. */
function focusStart(draft: Draft, focus: Focus): string[] {
  if (focus.kind !== "group") {
    if (draft.nodes.some((n) => n.id === focus.id)) return [focus.id];
    const holder = draft.groups.find((g) => g.collapsed && g.members.includes(focus.id));
    return holder ? [holder.id] : [];
  }
  const g = draft.groups.find((x) => x.id === focus.id);
  if (!g) return [];
  return g.collapsed ? [g.id] : g.members.filter((id) => draft.nodes.some((n) => n.id === id));
}

/** One step out from `frontier`: adds the new neighbours to `keep` and returns them. */
function stepOut(frontier: readonly string[], adj: Map<string, Set<string>>, keep: Set<string>): string[] {
  const next: string[] = [];
  for (const id of frontier) {
    for (const n of adj.get(id) ?? []) {
      if (keep.has(n)) continue;
      keep.add(n);
      next.push(n);
    }
  }
  return next;
}

/** Keeps the focused item and what is within two steps of it. Returns how many boards and groups it hid. */
function applyFocus(draft: Draft, focus: Focus): number {
  const adj = adjacency(draft.edges);
  const start = focusStart(draft, focus);
  const keep = new Set(start);
  let frontier = start;
  for (let hop = 0; hop < FOCUS_STEPS; hop++) frontier = stepOut(frontier, adj, keep);
  const hide = new Set(draft.nodes.filter((n) => !keep.has(n.id)).map((n) => n.id));
  const focusHidden = draft.nodes.filter((n) => hide.has(n.id) && n.kind !== "observable").length;
  drop(draft, hide);
  for (const g of draft.groups) if (!g.collapsed) g.members = g.members.filter((id) => keep.has(id));
  draft.groups = draft.groups.filter((g) => (g.collapsed ? keep.has(g.id) : g.members.length >= MIN_GROUP_MEMBERS));
  return focusHidden;
}

/** Without focus, an expanded group keeps only the members still drawn. Hides nothing, so returns 0. */
function pruneMembers(draft: Draft): number {
  const present = new Set(draft.nodes.map((n) => n.id));
  for (const g of draft.groups) if (!g.collapsed) g.members = g.members.filter((id) => present.has(id));
  return 0;
}
