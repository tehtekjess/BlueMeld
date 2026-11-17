import { describe, expect, it } from "vitest";
import { draftFromEvent, eventBody } from "./eventDraft";
import recordedEvents from "../../../test/fixtures/api/investigation-events.json";
import observables from "../../../test/fixtures/api/investigation-observables.json";
import type { TimelineEvent } from "@shared/types";

const events = recordedEvents as unknown as TimelineEvent[];
const acted = events.find((e) => e.principal)!;
const routed = events.find((e) => e.source && e.target)!;
const seen = observables.find((o) => o.type === "process")!;
const withObservables: TimelineEvent = {
  ...acted,
  observables: [
    { ...acted.principal!, observable_id: seen.id, type: seen.type, subtype: seen.subtype, value: seen.value },
  ],
};

describe("draftFromEvent: the form's draft for an existing event", () => {
  it("keeps the event's systems, as systems", () => {
    const d = draftFromEvent(routed);

    expect(d.source).toEqual({
      system_id: routed.source!.system_id,
      label: routed.source!.label,
      band: routed.source!.band,
    });
    expect(d.target).toEqual({
      system_id: routed.target!.system_id,
      label: routed.target!.label,
      band: routed.target!.band,
    });
  });

  it("keeps the principal and the observables as the board's observables", () => {
    const d = draftFromEvent(withObservables);

    expect(d.principal).toEqual({
      observable_id: acted.principal!.observable_id,
      type: acted.principal!.type,
      subtype: acted.principal!.subtype,
      value: acted.principal!.value,
    });
    expect(d.observables).toEqual([
      { observable_id: seen.id, type: seen.type, subtype: seen.subtype, value: seen.value },
    ]);
  });

  it("has no endpoint where the event has none", () => {
    expect(draftFromEvent({ ...routed, source: null, principal: null })).toEqual(
      expect.objectContaining({ source: null, principal: null }),
    );
  });
});

describe("eventBody: what the form saves", () => {
  it("sends an existing event back as it was", () => {
    expect(eventBody(draftFromEvent(withObservables))).toEqual({
      occurred_at: acted.occurred_at,
      precision: acted.precision,
      kind: acted.kind,
      source: null,
      target: { system_id: acted.target!.system_id },
      principal: { observable_id: acted.principal!.observable_id },
      observables: [{ observable_id: seen.id }],
      description_analyst: acted.description_analyst,
      description_management: acted.description_management,
      evidence_ids: acted.evidence_ids,
      confidence: acted.confidence,
    });
  });

  it("fills the defaults for an empty draft: no time, kind other, medium confidence", () => {
    expect(eventBody({})).toEqual({
      occurred_at: null,
      precision: "unknown",
      kind: "other",
      source: null,
      target: null,
      principal: null,
      observables: [],
      description_analyst: "",
      description_management: null,
      evidence_ids: [],
      confidence: "medium",
    });
  });

  it("sends typed values as type and value", () => {
    const body = eventBody({
      source: { type: "ip", value: "203.0.113.200", raw: " 203.0.113.200 " },
      principal: { type: "user", subtype: null, value: "CORP\\a.new" },
      observables: [{ type: "domain", subtype: "fqdn", value: "evil.example" }],
    });

    expect(body.source).toEqual({ type: "ip", value: "203.0.113.200" });
    expect(body.principal).toEqual({ type: "user", subtype: null, value: "CORP\\a.new" });
    expect(body.observables).toEqual([{ type: "domain", subtype: "fqdn", value: "evil.example" }]);
  });

  it("sends no time when the time is marked unknown", () => {
    expect(eventBody(draftFromEvent(routed), { unknownTime: true })).toEqual(
      expect.objectContaining({ occurred_at: null, precision: "unknown" }),
    );
  });

  it("takes a time without a precision as to the second", () => {
    expect(eventBody({ occurred_at: routed.occurred_at })).toEqual(
      expect.objectContaining({ occurred_at: routed.occurred_at, precision: "second" }),
    );
  });

  it("sends an empty management description as none", () => {
    expect(eventBody({ description_management: "" }).description_management).toBeNull();
  });
});
