import { describe, expect, it } from "vitest";
import type { Evidence, InvestigationObservable, TimelineEvent, TTPReportRow } from "@shared/types";
import { nth } from "../../../test/render";
import recordedEvents from "../../../test/fixtures/api/investigation-events.json";
import recordedEvidence from "../../../test/fixtures/api/investigation-evidence.json";
import recordedValues from "../../../test/fixtures/api/investigation-observables.json";
import recordedReports from "../../../test/fixtures/api/investigation-ttp-reports.json";
import { card } from "../page/pageTestKit";
import { coachKnown } from "./useStreamLookups";

const evidenceBase = nth(recordedEvidence as unknown as Evidence[], 0);
const event = nth(recordedEvents as unknown as TimelineEvent[], 0);
const value = nth(recordedValues as unknown as InvestigationObservable[], 0);
const report = nth(recordedReports as unknown as TTPReportRow[], 0);

const listed: Evidence = { ...evidenceBase, id: "ev_listed", card_id: "crd_listed" };
const uploaded: Evidence = { ...evidenceBase, id: "ev_uploaded", card_id: null };
const posted = card({ id: "crd_posted", evidence: { ...evidenceBase, id: "ev_posted", card_id: null } });
const note = card({ id: "crd_note" });

describe("coachKnown: what a coach answer may open on the board", () => {
  it("maps evidence to its card, from the evidence list or from a card's own evidence", () => {
    const known = coachKnown({ cards: [note, posted], evidence: [listed, uploaded] });

    expect(Object.fromEntries(known.evidenceCards)).toEqual({ ev_listed: "crd_listed", ev_posted: "crd_posted" });
  });

  it("keeps uploaded evidence that came from no card as an id", () => {
    const known = coachKnown({ cards: [note], evidence: [uploaded] });

    expect(known.ids.has("ev_uploaded")).toBe(true);
    expect(known.evidenceCards.has("ev_uploaded")).toBe(false);
  });

  it("names the board's values and its reports' keys, lower-cased", () => {
    const known = coachKnown({ cards: [], values: [value], reports: [report] });

    expect(Object.fromEntries(known.named)).toEqual({
      [value.value.toLowerCase()]: { kind: "observable", id: value.id },
      [report.key.toLowerCase()]: { kind: "ttp", id: report.id },
    });
    expect(known.pattern?.test(report.key.toUpperCase())).toBe(true);
  });

  it("knows the ids of the board's cards, events and evidence", () => {
    const known = coachKnown({ cards: [note, posted], events: [event], evidence: [listed, uploaded] });

    expect([...known.ids].sort()).toEqual(
      ["crd_note", "crd_posted", event.id, "ev_listed", "ev_uploaded", "ev_posted"].sort(),
    );
  });

  it("names nothing on a board with no values or reports", () => {
    const known = coachKnown({ cards: [note] });

    expect(known.named.size).toBe(0);
    expect(known.pattern).toBeNull();
  });
});
