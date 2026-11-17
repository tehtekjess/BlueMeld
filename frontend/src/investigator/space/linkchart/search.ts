// Finding things on the mind map: boards by number, title or theory, observables by type or value,
// and groups by name, including what is folded into a collapsed group (that group stays bright and
// counts what it holds). A number finds that board only: "#19" or "19" is board 19, not #190.

import type { ChartBoard, ChartData, ChartObservable } from "@shared/types";
import type { ChartView, VGroup } from "./model";

/** One thing the search found: a board, an observable or a group, and the collapsed group it is folded into. */
export interface SearchHit {
  kind: "board" | "observable" | "group";
  id: string;
  /** The collapsed group holding it, or null when it is drawn. */
  inside: string | null;
}

/** What a search found: the drawn nodes to keep bright, each hit in order, and how many hits each collapsed group holds. */
export interface SearchResult {
  bright: Set<string>;
  hits: SearchHit[];
  inside: Map<string, number>;
}

const BOARD_NUMBER = /^#?(\d+)$/;

/** How a query matches: by text, and (for a number) by board number. */
interface Query {
  text: string;
  number: number | null;
  /** "#19": a board number and nothing else. */
  numberOnly: boolean;
}

/** A lone "#" is no search yet: the board number is still being typed. */
const NUMBER_SIGN = "#";

function parse(raw: string): Query | null {
  const text = raw.trim().toLowerCase();
  if (!text || text === NUMBER_SIGN) return null;
  const m = BOARD_NUMBER.exec(text);
  return { text, number: m?.[1] ? Number(m[1]) : null, numberOnly: !!m && text.startsWith(NUMBER_SIGN) };
}

function boardMatches(b: ChartBoard, q: Query): boolean {
  if (q.number !== null && b.number === q.number) return true;
  return !q.numberOnly && `${b.title} ${b.theory}`.toLowerCase().includes(q.text);
}

function observableMatches(o: ChartObservable, q: Query): boolean {
  return !q.numberOnly && `${o.type} ${o.value}`.toLowerCase().includes(q.text);
}

function groupMatches(g: VGroup, q: Query): boolean {
  return !q.numberOnly && g.name.toLowerCase().includes(q.text);
}

/** Lookups over the chart data, built once per search. */
interface Index {
  boards: Map<string, ChartBoard>;
  obs: Map<string, ChartObservable>;
  /** Each observable's place in the chart data: a hit keeps its place whether or not a group folds it. */
  order: Map<string, number>;
}

/** The hit for one board or observable, or null when it doesn't match. */
function hitFor(id: string, ix: Index, q: Query, inside: string | null): SearchHit | null {
  const b = ix.boards.get(id);
  if (b) return boardMatches(b, q) ? { kind: "board", id, inside } : null;
  const o = ix.obs.get(id);
  return o && observableMatches(o, q) ? { kind: "observable", id, inside } : null;
}

/** Boards first, by number; then observables, in the order the chart lists them. */
function byKindAndNumber(ix: Index): (a: SearchHit, b: SearchHit) => number {
  const kind = (h: SearchHit): number => (h.kind === "board" ? 0 : 1);
  const num = (h: SearchHit): number => ix.boards.get(h.id)?.number ?? ix.order.get(h.id) ?? 0;
  return (a, b) => kind(a) - kind(b) || num(a) - num(b);
}

/** The boards and observables drawn on the view that match. */
function drawnHits(view: ChartView, ix: Index, q: Query, out: SearchResult): SearchHit[] {
  const hits: SearchHit[] = [];
  for (const n of view.nodes) {
    const hit = n.kind === "group" ? null : hitFor(n.id, ix, q, null);
    if (!hit) continue;
    out.bright.add(n.id);
    hits.push(hit);
  }
  return hits;
}

/** What is folded into collapsed group `g` that matches; the group stays bright and counts them. */
function foldedHits(g: VGroup, ix: Index, q: Query, out: SearchResult): SearchHit[] {
  const hits = g.members.flatMap((id) => hitFor(id, ix, q, g.id) ?? []);
  if (hits.length) {
    out.bright.add(g.id);
    out.inside.set(g.id, hits.length);
  }
  return hits;
}

/** What `raw` finds on the view, or null for an empty search (nothing is dimmed). */
export function searchChart(view: ChartView, data: ChartData, raw: string): SearchResult | null {
  const q = parse(raw);
  if (!q) return null;
  const ix: Index = {
    boards: new Map(data.boards.map((b) => [b.id, b])),
    obs: new Map(data.observables.map((o) => [o.id, o])),
    order: new Map(data.observables.map((o, i) => [o.id, i])),
  };
  const out: SearchResult = { bright: new Set(), hits: [], inside: new Map() };
  const named: SearchHit[] = [];
  const items = drawnHits(view, ix, q, out);
  for (const g of view.groups) {
    if (groupMatches(g, q)) {
      named.push({ kind: "group", id: g.id, inside: null });
      for (const id of g.collapsed ? [g.id] : g.members) out.bright.add(id);
    }
    if (g.collapsed) items.push(...foldedHits(g, ix, q, out));
  }
  out.hits = [...named, ...items.sort(byKindAndNumber(ix))];
  return out;
}
