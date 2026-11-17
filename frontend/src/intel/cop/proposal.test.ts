import { describe, expect, it } from "vitest";
import copSystems from "../../test/fixtures/api/intel-cop-systems.json";
import type { CopSystem } from "@shared/types";
import {
  cloneProposal,
  existingByName,
  isWorking,
  patchHost,
  removeHost,
  removeLink,
  removeSubnet,
  renameSubnet,
  type Proposal,
} from "./proposal";

const systems = copSystems as unknown as CopSystem[];
/** A hypervisor, a VM on it named by IP, a host in another subnet, and links written in mixed case. */
const p: Proposal = {
  hosts: [
    { hostname: "ESX-02", ip: "10.4.9.30", subnet: "10.4.9.0/24" },
    { hostname: "APP-01", ip: "10.4.9.31", subnet: "10.4.9.0/24", runs_on: "esx-02" },
    { hostname: "", ip: "10.4.8.5", subnet: "10.4.8.0/24", runs_on: "10.4.9.30" },
  ],
  subnets: [
    { cidr: "10.4.9.0/24", name: "App tier" },
    { cidr: "10.4.8.0/24", name: "Jump" },
  ],
  links: [
    { from: "esx-02", to: "APP-01" },
    { from: "10.4.8.5", to: "10.4.9.30" },
    { from: "APP-01", to: "10.4.8.5" },
  ],
};

describe("patchHost", () => {
  it("carries a new hostname through the links and runs_on that named the old one, in any case", () => {
    const out = patchHost(p, 0, { hostname: "ESX-03" });

    expect(out.hosts[0]?.hostname).toBe("ESX-03");
    expect(out.hosts[1]?.runs_on).toBe("ESX-03");
    expect(out.links).toEqual([{ from: "ESX-03", to: "APP-01" }, p.links[1], p.links[2]]);
  });

  it("changes only the host when its name stays", () => {
    const out = patchHost(p, 1, { role: "App server" });

    expect(out.hosts[1]).toEqual({ ...p.hosts[1], role: "App server" });
    expect(out.links).toEqual(p.links);
  });

  it("does not carry a name through when the host had none", () => {
    const out = patchHost(p, 2, { hostname: "JUMP-01" });

    expect(out.links).toEqual(p.links);
    expect(out.hosts[2]?.hostname).toBe("JUMP-01");
  });

  it("leaves the proposal as it is for a host it does not have", () => {
    expect(patchHost(p, 9, { hostname: "X" })).toBe(p);
  });
});

describe("removeHost", () => {
  it("drops the links to the host by name or IP, and what ran on it runs on nothing", () => {
    const out = removeHost(p, 0);

    expect(out.hosts.map((h) => h.ip)).toEqual(["10.4.9.31", "10.4.8.5"]);
    expect(out.hosts.map((h) => h.runs_on)).toEqual(["", ""]);
    expect(out.links).toEqual([{ from: "APP-01", to: "10.4.8.5" }]);
  });

  it("leaves the proposal as it is for a host it does not have", () => {
    expect(removeHost(p, -1)).toBe(p);
  });
});

describe("subnets and links", () => {
  it("renames one subnet", () => {
    expect(renameSubnet(p, 1, "Jump hosts").subnets).toEqual([
      p.subnets[0],
      { cidr: "10.4.8.0/24", name: "Jump hosts" },
    ]);
  });

  it("places only the removed subnet's hosts by IP", () => {
    const out = removeSubnet(p, 0, "10.4.9.0/24");

    expect(out.subnets).toEqual([p.subnets[1]]);
    expect(out.hosts.map((h) => h.subnet)).toEqual(["", "", "10.4.8.0/24"]);
  });

  it("removes one link", () => {
    expect(removeLink(p, 1).links).toEqual([p.links[0], p.links[2]]);
  });
});

describe("cloneProposal", () => {
  it("copies the hosts, subnets and links, so an edit leaves the original alone", () => {
    const copy = cloneProposal(p);
    copy.hosts[0]!.hostname = "CHANGED";
    copy.subnets[0]!.name = "CHANGED";
    copy.links[0]!.to = "CHANGED";

    expect(p.hosts[0]?.hostname).toBe("ESX-02");
    expect(p.subnets[0]?.name).toBe("App tier");
    expect(p.links[0]?.to).toBe("APP-01");
  });
});

describe("existingByName", () => {
  it("names COP systems by their lower-case hostnames and IPs only", () => {
    const dc = systems.find((s) => s.label === "DC-01")!;
    const withDomain = { ...dc, identifiers: [...dc.identifiers, { type: "domain", value: "dc01.corp.example" }] };

    const names = existingByName([withDomain]);

    expect([...names.entries()]).toEqual(dc.identifiers.map((i) => [i.value.toLowerCase(), dc.label]));
  });
});

describe("isWorking", () => {
  it.each([
    ["uploaded", true],
    ["processing", true],
    ["proposal_ready", false],
    ["failed", false],
  ])("treats %s as working: %s", (status, working) => {
    expect(isWorking(status)).toBe(working);
  });
});
