import { describe, expect, it, vi } from "vitest";
import type { MapLine, MapNode } from "@shared/types";
import mapFixture from "../../../test/fixtures/api/workspace-map.json";
import type { CollapseChoices } from "../collapseChoices";
import {
  actorsOnLines,
  collapsedSubnets,
  collapseKey,
  decideDefaults,
  hiddenSystems,
  loadCollapse,
  loadLayers,
  matchingNodeIds,
  saveCollapse,
  saveLayers,
  subnetSizes,
  type SubnetDefaults,
} from "./mapState";

const KEY = "bluemeld.map.layers";
const nodes = mapFixture.nodes as unknown as MapNode[];
const lines = mapFixture.lines as unknown as MapLine[];
const labelsOf = (ids: string[]) => ids.map((id) => nodes.find((n) => n.id === id)?.label);

describe("map layers", () => {
  it("start with TTP reports only when nothing is stored", () => {
    expect(loadLayers()).toEqual({ ttp: true, events: false });
  });

  it.each([
    ["what was stored", '{"ttp":false,"events":true}', { ttp: false, events: true }],
    ["events off unless stored as true", '{"ttp":true,"events":"yes"}', { ttp: true, events: false }],
    ["events off when only TTP reports were stored", '{"ttp":false}', { ttp: false, events: false }],
    ["the default for an unreadable value", "{not json", { ttp: true, events: false }],
    ["the default for a value of the wrong shape", '{"ttp":"on"}', { ttp: true, events: false }],
    ["the default for a stored list", "[true,false]", { ttp: true, events: false }],
  ])("start from %s", (_case, stored, expected) => {
    localStorage.setItem(KEY, stored);

    expect(loadLayers()).toEqual(expected);
  });

  it("are remembered in this browser", () => {
    saveLayers({ ttp: false, events: true });

    expect(loadLayers()).toEqual({ ttp: false, events: true });
  });

  it("are not remembered, without an error, when storage is blocked", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });

    expect(() => saveLayers({ ttp: false, events: true })).not.toThrow();
    expect(loadLayers()).toEqual({ ttp: true, events: false });
  });
});

describe("threat actors on the map", () => {
  it("counts each actor's TTP lines, named actors first, then by count", () => {
    expect(actorsOnLines(lines).map((a) => [a.name, a.n])).toEqual([
      ["INVOICE SPIDER", 7],
      ["VPN sprayer (192.0.2.x)", 1],
      ["Unknown actor", 2],
    ]);
  });

  it("ignores events lines and lines without an actor", () => {
    const ttp = lines.find((l) => l.layer === "ttp")!;

    expect(actorsOnLines([...lines.filter((l) => l.layer === "events"), { ...ttp, actor: null }])).toEqual([]);
  });

  it("finds no actors on a map with no lines", () => {
    expect(actorsOnLines([])).toEqual([]);
  });
});

describe("finding systems", () => {
  it.each([
    ["by name", "wks-fin", ["WKS-FIN-03", "WKS-FIN-07"]],
    ["by address", "10.4.1.", ["DC-01", "FS-01"]],
    ["by role", "domain controller", ["DC-01"]],
    ["nothing for a value no system has", "no-such-host", []],
  ])("finds systems %s", (_case, search, expected) => {
    // which systems match, whatever order the map lists them in
    expect(labelsOf(matchingNodeIds(nodes, search)).sort()).toEqual(expected);
  });

  it("reads identifiers given as objects", () => {
    const node = { ...nodes[0]!, label: "HOST-A", role: "", identifiers: [{ type: "ip", value: "172.16.0.9" }] };

    expect(matchingNodeIds([node as unknown as MapNode], "172.16")).toEqual([node.id]);
  });

  it("finds a system with no identifiers or role by name", () => {
    const node = { ...nodes[0]!, label: "HOST-B", role: null, identifiers: undefined };

    expect(matchingNodeIds([node as unknown as MapNode], "host-b")).toEqual([node.id]);
  });
});

describe("collapsed subnets", () => {
  /** `count` systems in subnet `subnet`. */
  const inSubnet = (subnet: string, count: number): MapNode[] =>
    Array.from({ length: count }, (_, i) => ({ ...nodes[0]!, id: `${subnet}-${i}`, subnet_id: subnet }));
  /** A map of 501 systems: a subnet of 21, one of 20, and 460 systems in none. */
  const large = [
    ...inSubnet("big", 21),
    ...inSubnet("edge", 20),
    ...inSubnet("none", 460).map((n) => ({ ...n, subnet_id: null })),
  ];
  const none: CollapseChoices = { collapsed: [], expanded: [] };
  const noDefaults: SubnetDefaults = new Map();
  /** The defaults decided for `map` when it is the first the viewer sees. */
  const firstDefaults = (map: MapNode[]) =>
    decideDefaults(noDefaults, { sizes: subnetSizes(map), systems: map.length });
  /** The subnets `map` draws collapsed, with defaults decided when the viewer first saw `seen`. */
  const collapsedOn = (
    map: MapNode[],
    { seen = map, choices = none }: { seen?: MapNode[]; choices?: CollapseChoices } = {},
  ) => [...collapsedSubnets(subnetSizes(map).keys(), { defaults: firstDefaults(seen), choices })].sort();

  it("are none on a map of up to 500 systems", () => {
    expect(collapsedOn(large.slice(1))).toEqual([]);
  });

  it("are, on a map of more than 500 systems, the subnets of more than 20 systems", () => {
    expect(collapsedOn(large)).toEqual(["big"]);
  });

  it("count a guest with no subnet in its host's subnet, as the layout places it", () => {
    const guest = { ...nodes[0]!, id: "edge-guest", subnet_id: null, runs_on_id: "edge-0" };

    expect(collapsedOn([...large, guest])).toEqual(["big", "edge"]);
  });

  it("follow the viewer's own choice over the default", () => {
    const choices = { collapsed: ["edge"], expanded: ["big"] };

    expect(collapsedOn(large, { choices })).toEqual(["edge"]);
  });

  it("keep the defaults decided when the map was first seen, whatever its size now", () => {
    expect(collapsedOn(large.slice(1), { seen: large })).toEqual(["big"]);
  });

  it("leave out a subnet the map no longer shows", () => {
    const withoutBig = large.filter((n) => n.subnet_id !== "big");

    expect(collapsedOn(withoutBig, { seen: large })).toEqual([]);
  });

  it("decide a subnet first seen later by the map as it is then", () => {
    const later = [...large, ...inSubnet("new", 21)];

    const defaults = decideDefaults(firstDefaults(large), { sizes: subnetSizes(later), systems: later.length });

    expect([...defaults]).toEqual([
      ["big", true],
      ["edge", false],
      ["new", true],
    ]);
  });

  it("stay the same defaults when no subnet is new", () => {
    const defaults = firstDefaults(large);

    expect(decideDefaults(defaults, { sizes: subnetSizes(large.slice(1)), systems: large.length - 1 })).toBe(defaults);
  });

  it("are remembered per workspace in this browser", () => {
    saveCollapse("ws_1", { collapsed: ["a"], expanded: ["b"] });

    expect([loadCollapse("ws_1"), loadCollapse("ws_2")]).toEqual([{ collapsed: ["a"], expanded: ["b"] }, none]);
    expect(localStorage.getItem(collapseKey("ws_1"))).toBe('{"collapsed":["a"],"expanded":["b"]}');
  });

  it.each([
    ["an unreadable value", "{not json"],
    ["a value of the wrong shape", '{"collapsed":"a","expanded":[]}'],
    ["a list of the wrong things", '{"collapsed":[1],"expanded":[]}'],
  ])("start with no choices from %s", (_case, stored) => {
    localStorage.setItem(collapseKey("ws_1"), stored);

    expect(loadCollapse("ws_1")).toEqual(none);
  });

  it("are not remembered, without an error, when storage is blocked", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });

    expect(() => saveCollapse("ws_1", none)).not.toThrow();
  });

  it("hide search matches, which are counted by subnet", () => {
    const hidden = hiddenSystems(large, {
      ids: ["big-1", "big-2", "edge-1", "none-1"],
      collapsed: new Set(["big"]),
    });

    expect(hidden).toEqual({ count: 2, subnets: ["big"] });
  });

  it("hide a guest with no subnet inside its host's collapsed subnet", () => {
    const guest = { ...nodes[0]!, id: "big-guest", subnet_id: null, runs_on_id: "big-0" };

    const hidden = hiddenSystems([...large, guest], { ids: [guest.id], collapsed: new Set(["big"]) });

    expect(hidden).toEqual({ count: 1, subnets: ["big"] });
  });
});
