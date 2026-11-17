import { describe, expect, it } from "vitest";
import { nth } from "../../test/render";
import queueSample from "../../test/fixtures/api/intel-queue.json";
import workspaces from "../../test/fixtures/api/workspaces.json";
import type { IntelTTPRow } from "@shared/types";
import { filterQueue, groupQueue, parseQueueFilter, QUEUE_FILTERS } from "./group";

const queue = queueSample as unknown as IntelTTPRow[];
const withManagement = nth(queue, 0); // with Management, attributed to a curated actor
const inReview = nth(queue, 1); // claimed: in Intel review
const submitted = nth(queue, 2); // submitted, attributed to a team proposal
const otherWorkspace = nth(workspaces, 1);
const keys = (rows: IntelTTPRow[]) => rows.map((t) => t.key);

describe("parseQueueFilter", () => {
  it.each(QUEUE_FILTERS.map((f) => [f]))("reads the filter %s from the URL", (f) => {
    expect(parseQueueFilter(f)).toBe(f);
  });

  it.each([[null], [""], ["accepted"], ["HELD"]])("falls back to waiting for %j", (value) => {
    expect(parseQueueFilter(value)).toBe("waiting");
  });
});

describe("filterQueue", () => {
  it("keeps the reports with the Intel cell that are not held for waiting", () => {
    const held = { ...inReview, held: true };

    const rows = filterQueue([withManagement, held, submitted], "waiting", "", "");

    expect(keys(rows)).toEqual([submitted.key]);
  });

  it.each([
    ["held", { held: true }],
    ["external", { status: "external_review" }],
    ["management", { status: "with_management" }],
  ] as const)("keeps only the %s reports", (filter, change) => {
    const match = { ...submitted, ...change };

    const rows = filterQueue([inReview, match], filter, "", "");

    expect(rows).toEqual([match]);
  });

  it("keeps every report for all", () => {
    expect(filterQueue(queue, "all", "", "")).toEqual(queue);
  });

  it("keeps only the chosen workspace's reports", () => {
    const elsewhere = { ...submitted, workspace_id: otherWorkspace.id };

    expect(filterQueue([inReview, elsewhere], "all", otherWorkspace.id, "")).toEqual([elsewhere]);
  });

  it.each([
    ["the key", inReview.key.toLowerCase()],
    ["the title", inReview.title.toUpperCase()],
    ["the ATT&CK ID", inReview.attack_id!],
    ["the technique", inReview.technique!.name],
    ["the actor", inReview.threat_actor!.name.toLowerCase()],
  ])("finds a report by %s, ignoring case", (_what, q) => {
    expect(keys(filterQueue([inReview, submitted], "all", "", q))).toEqual([inReview.key]);
  });

  it("ignores a search of only spaces", () => {
    expect(filterQueue([inReview, submitted], "all", "", "   ")).toHaveLength(2);
  });

  it("searches reports without a technique or an actor", () => {
    const bare = { ...submitted, attack_id: null, technique: null, threat_actor: null };

    expect(filterQueue([bare], "all", "", bare.title)).toEqual([bare]);
    expect(filterQueue([bare], "all", "", "spider")).toEqual([]);
  });
});

describe("groupQueue", () => {
  it("groups by workspace, then by actor, in queue order", () => {
    const elsewhere = { ...submitted, workspace_id: otherWorkspace.id, workspace_name: otherWorkspace.name };

    const groups = groupQueue([withManagement, elsewhere, inReview], "workspace");

    expect(groups.map((g) => [g.label, g.count, g.actor])).toEqual([
      [withManagement.workspace_name, 2, null],
      [otherWorkspace.name, 1, null],
    ]);
    expect(nth(groups, 0).sub.map((s) => [s.label, keys(s.rows)])).toEqual([
      [withManagement.threat_actor!.name, [withManagement.key, inReview.key]],
    ]);
  });

  it("groups by actor, then by workspace, with reports without an actor under No actor", () => {
    const unattributed = { ...submitted, threat_actor: null };

    const groups = groupQueue([unattributed, withManagement, inReview], "actor");

    expect(groups.map((g) => [g.key, g.label, g.count])).toEqual([
      ["none", "No actor", 1],
      [withManagement.threat_actor!.id, withManagement.threat_actor!.name, 2],
    ]);
    expect(nth(groups, 1).actor).toEqual(withManagement.threat_actor);
    expect(nth(groups, 1).sub.map((s) => [s.label, s.actor, s.rows.length])).toEqual([
      [withManagement.workspace_name, null, 2],
    ]);
  });

  it("makes no groups from an empty queue", () => {
    expect(groupQueue([], "workspace")).toEqual([]);
  });
});
