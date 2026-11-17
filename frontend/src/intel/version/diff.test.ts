import { describe, expect, it } from "vitest";
import { nth } from "../../test/render";
import draftSample from "../../test/fixtures/api/intel-version-draft.json";
import versionSample from "../../test/fixtures/api/intel-version.json";
import type { TTPSnapshot, VersionDetail, VersionDraft } from "@shared/types";
import { setDiff, versionDiff, type DraftText } from "./diff";

const draft = draftSample as unknown as VersionDraft;
const snap = draft.snapshot;
const event = nth(snap.events, 0);
const [sourceSystem, targetSystem] = [nth(snap.systems, 0), nth(snap.systems, 1)];
const unchanged: DraftText = { text: snap.management_text, tlp: "AMBER", descs: {} };

/** The previous version: the snapshot being prepared with `over` changed, marked `tlp`. */
function previous(over: Partial<TTPSnapshot> = {}, tlp = "AMBER"): VersionDetail {
  return { ...(versionSample as unknown as VersionDetail), tlp, snapshot: { ...snap, ...over } };
}

const diff = (prev: VersionDetail, text: DraftText = unchanged) => versionDiff(prev, snap, text, "Management");
const text = (s: string) => ({ kind: "text", text: s });

describe("versionDiff", () => {
  it("finds nothing when the version is unchanged", () => {
    expect(diff(previous())).toEqual([]);
  });

  it("shows the text for Management as edited, a missing one as a dash, under the organization's label", () => {
    const rows = versionDiff(previous({ management_text: "" }), snap, { ...unchanged, text: "New text" }, "Board");

    expect(rows).toEqual([{ label: "Text for Board", from: text("—"), to: text("New text") }]);
  });

  it.each([
    ["a new marking", "GREEN", "RED", "RED"],
    ["a removed marking", "GREEN", "", null],
  ])("shows %s", (_what, before, edited, after) => {
    expect(diff(previous({}, before), { ...unchanged, tlp: edited })).toEqual([
      { label: "TLP", from: { kind: "tlp", tlp: before }, to: { kind: "tlp", tlp: after } },
    ]);
  });

  it("shows a changed technique", () => {
    expect(diff(previous({ attack_id: "T1041" }))).toEqual([
      { label: "Technique", from: text("T1041"), to: text(snap.attack_id!) },
    ]);
  });

  it.each([
    ["no actor before", { threat_actor: null }, "— (Unattributed)"],
    ["another confidence", { attribution_confidence: "likely" }, `${snap.threat_actor!.name} (Likely)`],
    ["a confidence without a label", { attribution_confidence: "probable" }, `${snap.threat_actor!.name} (probable)`],
  ] as const)("shows the actor when it had %s", (_what, over, before) => {
    expect(diff(previous(over as Partial<TTPSnapshot>))).toEqual([
      { label: "Actor", from: text(before), to: text(`${snap.threat_actor!.name} (Unattributed)`) },
    ]);
  });

  it("shows first and last seen at each version's precision", () => {
    const rows = diff(
      previous({ first_seen: "2026-09-20T10:11:12Z", last_seen: "2026-09-22T08:00:00Z", precision: "day" }),
    );

    expect(rows).toEqual([
      { label: "First seen", from: text("2026-09-20"), to: text("2026-09-21 16:22:29Z") },
      { label: "Last seen", from: text("2026-09-22"), to: text("2026-09-21 16:22:29Z") },
    ]);
  });

  it("shows a changed assessment, and none when both are empty", () => {
    expect(diff(previous({ intel_assessment: "Earlier view" }))).toEqual([
      { label: "Assessment", from: text("Earlier view"), to: text("—") },
    ]);
    expect(diff(previous({ intel_assessment: null as unknown as string }))).toEqual([]);
  });

  it("lists the systems, observables, events and evidence added and removed", () => {
    const retired = { ...sourceSystem, system_id: `${sourceSystem.system_id}_old`, label: "WKS-OLD", role: "source" };

    const rows = diff(previous({ systems: [sourceSystem, retired], observables: [], events: [], evidence: [] }));

    const obs = nth(snap.observables, 0);
    expect(rows).toEqual([
      {
        label: "Systems",
        from: { kind: "list", change: "del", items: ["WKS-OLD (source)"] },
        to: { kind: "list", change: "add", items: [`${targetSystem.label} (${targetSystem.role})`] },
      },
      {
        label: "Observables",
        from: text("—"),
        to: { kind: "list", change: "add", items: [`${obs.value} · ${obs.field_label}`] },
      },
      { label: "Events", from: text("—"), to: { kind: "list", change: "add", items: ["2026-09-21 16:22:29Z exfil"] } },
      {
        label: "Evidence",
        from: text("—"),
        to: { kind: "list", change: "add", items: [nth(snap.evidence, 0).caption] },
      },
    ]);
  });

  it("names removed items only, an unlabelled observable by its value and evidence by its file or id", () => {
    const obs = { ...nth(snap.observables, 0), observable_id: "obs_gone", field_label: "" };
    const file = { ...nth(snap.evidence, 0), id: "ev_file", caption: "", filename: "pcap.zip" };
    const bare = { ...nth(snap.evidence, 0), id: "ev_bare", caption: "", filename: null };

    const rows = diff(previous({ observables: [...snap.observables, obs], evidence: [...snap.evidence, file, bare] }));

    expect(rows).toEqual([
      { label: "Observables", from: { kind: "list", change: "del", items: [obs.value] }, to: text("—") },
      { label: "Evidence", from: { kind: "list", change: "del", items: ["pcap.zip", "ev_bare"] }, to: text("—") },
    ]);
  });

  it.each([
    ["the snapshot's description", {}, event.description_management],
    ["the description being edited", { [event.id]: "Edited for Management" }, "Edited for Management"],
  ])("counts an event reworded since the previous version, showing %s", (_what, descs, shown) => {
    const before = { ...event, description_management: "Old words" };

    expect(diff(previous({ events: [before] }), { ...unchanged, descs })).toEqual([
      {
        label: "Event descriptions",
        from: text("1 reworded"),
        to: { kind: "lines", lines: [{ id: event.id, text: shown }] },
      },
    ]);
  });

  it("does not count an event whose edit puts back the previous words", () => {
    const before = { ...event, description_management: "Old words" };

    expect(diff(previous({ events: [before] }), { ...unchanged, descs: { [event.id]: "Old words" } })).toEqual([]);
  });
});

describe("setDiff", () => {
  it("finds the items only in the second list (added) and only in the first (removed)", () => {
    expect(setDiff(["a", "b", "c"], ["b", "c", "d"], (x) => x)).toEqual({ added: ["d"], removed: ["a"] });
  });
});
