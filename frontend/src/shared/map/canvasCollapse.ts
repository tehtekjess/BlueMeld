// Collapsed subnets: a subnet tile drawn as one summary node, what the summary says, and the lines and edges that
// end at it instead of at its systems. Pure functions only (no DOM).

import { plural } from "../format";
import type { MapEdge, MapLine, NodeState } from "../types";
import { numberOr } from "./canvasModel";

/** The summary of a collapsed tile, as lines and edges name their ends: one id per tile (a subnet has a tile in each
 * column its systems sit in). */
export function summaryId(tileKey: string): string {
  return `summary:${tileKey}`;
}

/** How many of a tile's systems are in each state. */
export type StateCounts = Readonly<Record<NodeState, number>>;

/** The states a summary names, in the order it names them; untouched systems go unmentioned. */
const NAMED_STATES = ["compromised", "touched", "contained"] as const satisfies readonly NodeState[];

/** Worst first: a system still compromised outweighs one contained, which outweighs one only touched. */
const WORST_FIRST: readonly NodeState[] = ["compromised", "contained", "touched", "untouched"];

/** Count the states of a tile's systems. */
export function stateCounts(states: Iterable<NodeState>): StateCounts {
  const counts: Record<NodeState, number> = { untouched: 0, touched: 0, compromised: 0, contained: 0 };
  for (const s of states) counts[s] += 1;
  return counts;
}

/** The worst state any of the systems is in: what a summary is coloured by. */
export function worstState(counts: StateCounts): NodeState {
  return WORST_FIRST.find((s) => counts[s] > 0) ?? "untouched";
}

/** "3 compromised · 5 touched · 1 contained": only the states some system is in; "" when every one is untouched. */
export function stateSummary(counts: StateCounts): string {
  return NAMED_STATES.filter((s) => counts[s] > 0)
    .map((s) => `${counts[s]} ${s}`)
    .join(" · ");
}

/** "1 system", "12 systems". */
export function systemCount(n: number): string {
  return plural(n, "system");
}

/** "1 match", "3 matches". */
export function matchCount(n: number): string {
  return plural(n, "match", "matches");
}

/** Where a line or edge end is drawn: the system's own id, or the summary id of the collapsed tile it sits in. */
export type AnchorOf = (id: string) => string;

/** The key lines and edges are merged by: the same two ends, as drawn. Lines between two systems that both show keep
 * a key of their own, so nothing merges on a map with no collapsed subnet. */
function pairKey(ends: readonly [string, string], anchored: readonly [string, string], own: string): string | null {
  if (anchored[0] === ends[0] && anchored[1] === ends[1]) return own;
  if (anchored[0] === anchored[1]) return null;
  return `${anchored[0]}|${anchored[1]}`;
}

/** The values of both lists, once each, sorted. */
function union(a: readonly string[] | undefined, b: readonly string[] | undefined): string[] {
  return [...new Set([...(a ?? []), ...(b ?? [])])].sort();
}

function laterOf(a: string | null | undefined, b: string | null | undefined): string | null {
  if (!a || !b) return a || b || null;
  return a > b ? a : b;
}

/** A line as the map draws it. An events line merged from several says so: its own ends are only those of the
 * first. */
export interface DrawnLine extends MapLine {
  readonly merged?: boolean;
}

function mergeEvents(a: DrawnLine, b: MapLine): DrawnLine {
  return {
    ...a,
    count: numberOr(a.count, 1) + numberOr(b.count, 1),
    kinds: union(a.kinds, b.kinds),
    investigations: union(a.investigations, b.investigations),
    last: laterOf(a.last, b.last),
    merged: true,
  };
}

/**
 * The lines as drawn when some subnets are collapsed. Events lines that end at the same two places merge into one,
 * their events, kinds and boards added up (its width and tooltip already show the count); one inside a collapsed tile
 * is not drawn. TTP report lines stay one per report, so each still opens its report; parallel ones fan out as they
 * do between two systems, and one inside a collapsed tile still rings the systems it affected elsewhere.
 */
export function mergeLines(lines: readonly MapLine[], anchorOf: AnchorOf): DrawnLine[] {
  const merged = new Map<string, DrawnLine>();
  lines.forEach((l, i) => {
    const own = `line ${i}`;
    if (l.layer !== "events" || !l.from || !l.to) {
      merged.set(own, l);
      return;
    }
    const key = pairKey([l.from, l.to], [anchorOf(l.from), anchorOf(l.to)], own);
    if (key === null) return;
    const seen = merged.get(key);
    merged.set(key, seen ? mergeEvents(seen, l) : l);
  });
  return [...merged.values()];
}

/** The stored edges as drawn when some subnets are collapsed: one per kind between the same two places, their
 * counts added up; an edge inside one collapsed tile is not drawn. */
export function mergeEdges(edges: readonly MapEdge[], anchorOf: AnchorOf): MapEdge[] {
  const merged = new Map<string, MapEdge>();
  edges.forEach((e, i) => {
    const key = pairKey([e.from, e.to], [anchorOf(e.from), anchorOf(e.to)], `edge ${i}`);
    if (key === null) return;
    const kindKey = `${e.kind}|${key}`;
    const seen = merged.get(kindKey);
    merged.set(kindKey, seen ? { ...seen, count: numberOr(seen.count, 1) + numberOr(e.count, 1) } : e);
  });
  return [...merged.values()];
}
