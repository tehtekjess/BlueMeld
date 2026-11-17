import { describe, expect, it } from "vitest";
import type { MapEdge, MapLine, NodeState } from "../types";
import {
  matchCount,
  mergeEdges,
  mergeLines,
  stateCounts,
  stateSummary,
  summaryId,
  systemCount,
  worstState,
} from "./canvasCollapse";

/** Systems a, b in one collapsed tile (drawn as S), c and d showing. */
const anchorOf = (id: string): string => ({ a: "S", b: "S" })[id] ?? id;
const noneCollapsed = (id: string): string => id;
const events = (from: string, to: string, extra: Partial<MapLine> = {}): MapLine => ({
  layer: "events",
  from,
  to,
  count: 1,
  kinds: ["connection"],
  investigations: ["inv_1"],
  last: "2026-10-01T10:00:00Z",
  ...extra,
});
const report = (from: string | null, to: string, key: string): MapLine => ({ layer: "ttp", from, to, key });
const edge = (from: string, to: string, kind = "connection", count = 1): MapEdge => ({ from, to, kind, count });

describe("a summary's words", () => {
  it.each<[NodeState[], string]>([
    [["untouched", "untouched"], ""],
    [["touched"], "1 touched"],
    [
      ["contained", "compromised", "compromised", "touched", "touched", "touched"],
      "2 compromised · 3 touched · 1 contained",
    ],
  ])("names only the states some system is in: %j", (states, words) => {
    expect(stateSummary(stateCounts(states))).toBe(words);
  });

  it.each<[NodeState[], NodeState]>([
    [[], "untouched"],
    [["untouched", "touched"], "touched"],
    [["touched", "contained"], "contained"],
    [["contained", "compromised", "touched"], "compromised"],
  ])("is coloured by the worst state: %j", (states, worst) => {
    expect(worstState(stateCounts(states))).toBe(worst);
  });

  it.each([
    [1, "1 system", "1 match"],
    [2, "2 systems", "2 matches"],
  ])("counts %i in the singular or the plural", (n, systems, matches) => {
    expect([systemCount(n), matchCount(n)]).toEqual([systems, matches]);
  });

  it("names each tile's summary apart", () => {
    expect(summaryId("blue sub_1")).not.toBe(summaryId("red sub_1"));
  });
});

describe("lines to a collapsed subnet", () => {
  it("merge events lines that end at the same two places, adding up events, kinds and boards", () => {
    const merged = mergeLines(
      [
        events("a", "c", { count: 2, kinds: ["execution"], investigations: ["inv_2"], last: "2026-10-02T09:00:00Z" }),
        events("b", "c", { count: 3 }),
      ],
      anchorOf,
    );

    expect(merged).toEqual([
      {
        layer: "events",
        from: "a",
        to: "c",
        count: 5,
        kinds: ["connection", "execution"],
        investigations: ["inv_1", "inv_2"],
        last: "2026-10-02T09:00:00Z",
        merged: true,
      },
    ]);
  });

  it("keep events lines going the other way apart", () => {
    expect(mergeLines([events("a", "c"), events("c", "b")], anchorOf)).toHaveLength(2);
  });

  it("keep one TTP report line per report, so each still opens its report", () => {
    const lines = [report("a", "c", "T1"), report("b", "c", "T2"), report(null, "a", "T3")];

    expect(mergeLines(lines, anchorOf)).toEqual(lines);
  });

  it("draw no events line inside one collapsed subnet", () => {
    expect(mergeLines([events("a", "b")], anchorOf)).toEqual([]);
  });

  it("keep a TTP report line inside one collapsed subnet, for the systems it affected elsewhere (regression: collapsing hid their rings)", () => {
    const inside = report("a", "b", "T1");

    expect(mergeLines([inside], anchorOf)).toEqual([inside]);
  });

  it("change nothing on a map with no collapsed subnet", () => {
    const lines = [events("c", "d"), events("c", "d", { count: 4 }), report("c", "d", "T1")];

    expect(mergeLines(lines, noneCollapsed)).toEqual(lines);
  });
});

describe("edges to a collapsed subnet", () => {
  it("merge edges of one kind between the same two places, adding up their counts", () => {
    expect(mergeEdges([edge("a", "c", "connection", 2), edge("b", "c", "connection", 3)], anchorOf)).toEqual([
      edge("a", "c", "connection", 5),
    ]);
  });

  it("keep edges of different kinds apart", () => {
    expect(mergeEdges([edge("a", "c", "connection"), edge("b", "c", "trust")], anchorOf)).toHaveLength(2);
  });

  it("count an edge without a count as one", () => {
    const [merged] = mergeEdges(
      [
        { from: "a", to: "c", kind: "link" },
        { from: "b", to: "c", kind: "link" },
      ],
      anchorOf,
    );

    expect(merged?.count).toBe(2);
  });

  it("draw no edge inside one collapsed subnet, and change nothing without one", () => {
    expect(mergeEdges([edge("a", "b", "trust")], anchorOf)).toEqual([]);
    expect(mergeEdges([edge("c", "d"), edge("c", "d")], noneCollapsed)).toHaveLength(2);
  });
});
