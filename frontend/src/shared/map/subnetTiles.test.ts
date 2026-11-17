import { describe, expect, it } from "vitest";
import type { MapData, MapNode, Subnet } from "../types";
import mapFixture from "../../test/fixtures/api/workspace-map.json";
import { subnetBand, subnetLabel, subnetTiles } from "./subnetTiles";

const recordedMap = mapFixture as unknown as MapData;
const node = (label: string): MapNode => recordedMap.nodes.find((n) => n.label === label)!;
const dc = node("DC-01");
const fs = node("FS-01");
const red = node("203.0.113.44");
const servers = recordedMap.subnets.find((s) => s.id === dc.subnet_id)!;

/** The tiles as (column, subnet, members) for easy comparison. */
function tilesOf(nodes: MapNode[]) {
  return subnetTiles(nodes).map((t) => [t.band, t.subnetId, t.members.map((m) => m.label)]);
}

describe("subnetTiles", () => {
  it("groups the systems of one subnet in one column into one tile", () => {
    expect(tilesOf([dc, { ...fs, subnet_id: dc.subnet_id }])).toEqual([["blue", dc.subnet_id, ["DC-01", "FS-01"]]]);
  });

  it.each(["red", "grey"] as const)("draws a tile for a subnet's systems in %s space", (band) => {
    const c2 = { ...red, band, subnet_id: "sub_c2" };

    expect(tilesOf([c2])).toEqual([[band, "sub_c2", [red.label]]]);
  });

  it("gives a system moved to another space by hand a tile of its subnet in its own column", () => {
    const moved = { ...fs, band: "red" as const, subnet_id: dc.subnet_id };

    expect(tilesOf([dc, moved])).toEqual([
      ["blue", dc.subnet_id, ["DC-01"]],
      ["red", dc.subnet_id, ["FS-01"]],
    ]);
  });

  describe("a guest with no subnet of its own (environment/map_layout.py places it with its host)", () => {
    const host = { ...dc, id: "host", label: "ESX-02", runs_on_id: null };
    const vm = { ...fs, id: "vm", label: "VM-1", subnet_id: null, runs_on_id: "host" };

    it("sits in its host's tile", () => {
      expect(tilesOf([host, vm])).toEqual([["blue", dc.subnet_id, ["ESX-02", "VM-1"]]]);
    });

    it("sits in the tile of the nearest host up its chain that has a subnet", () => {
      const container = { ...vm, id: "ct", label: "CT-1", runs_on_id: "vm" };

      expect(tilesOf([host, vm, container])).toEqual([["blue", dc.subnet_id, ["ESX-02", "VM-1", "CT-1"]]]);
    });

    it("sits in no tile when its host is in another band's column", () => {
      expect(tilesOf([host, { ...vm, band: "grey" }])).toEqual([["blue", dc.subnet_id, ["ESX-02"]]]);
    });

    it("sits in no tile when its chain loops without a subnet", () => {
      const a = { ...vm, id: "a", runs_on_id: "b" };
      const b = { ...vm, id: "b", runs_on_id: "a" };

      expect(tilesOf([a, b])).toEqual([]);
    });
  });

  it("draws no tile for systems in no subnet", () => {
    expect(
      tilesOf([
        { ...red, subnet_id: null },
        { ...dc, subnet_id: undefined },
      ]),
    ).toEqual([]);
  });
});

describe("subnetBand", () => {
  it.each(["red", "grey", "blue"] as const)("is the subnet's own band, %s", (band) => {
    expect(subnetBand({ ...servers, band, is_blue: band === "blue" })).toBe(band);
  });

  it.each([
    [true, "blue"],
    [false, "grey"],
  ])("reads is_blue %s as %s for a replay recorded before subnets had a band", (isBlue, band) => {
    const old: Subnet = { id: servers.id, cidr: servers.cidr, name: servers.name, is_blue: isBlue };

    expect(subnetBand(old)).toBe(band);
  });
});

describe("subnetLabel", () => {
  it.each([
    ["Servers", "10.4.1.0/24", "Servers · 10.4.1.0/24"],
    ["", "10.4.1.0/24", "10.4.1.0/24"],
  ])("names %j %s as %j", (name, cidr, label) => {
    expect(subnetLabel({ ...servers, name, cidr })).toBe(label);
  });

  it("is blank for a subnet the map has no details of", () => {
    expect(subnetLabel(undefined)).toBe("");
  });
});
