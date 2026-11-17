import { describe, expect, it } from "vitest";
import reviewSample from "../../test/fixtures/api/intel-ttp-report-review.json";
import type { TTPReport, TTPStatus } from "@shared/types";
import { changedKeys, zoneChanges, zoneOf, zoneRights, type ZoneForm } from "./zoneForm";

const report = reviewSample as unknown as TTPReport;
const form: ZoneForm = {
  threat_actor_id: report.threat_actor!.id,
  attribution_confidence: "likely",
  attribution_rationale: "Same lure and infrastructure",
  intel_assessment: "Consistent with the cluster",
  tlp: "AMBER",
  management_text: "Files left the company.",
};

describe("zoneOf", () => {
  it("reads the zone's fields from the report", () => {
    expect(zoneOf({ ...report, tlp: "GREEN", intel_assessment: "Assessed" })).toEqual({
      threat_actor_id: report.threat_actor!.id,
      attribution_confidence: report.attribution_confidence,
      attribution_rationale: report.attribution_rationale,
      intel_assessment: "Assessed",
      tlp: "GREEN",
      management_text: report.management_text,
    });
  });

  it("holds missing values as empty text", () => {
    const bare = { ...report, threat_actor: null, tlp: null, attribution_rationale: null, intel_assessment: null };

    expect(zoneOf(bare as unknown as TTPReport)).toMatchObject({
      threat_actor_id: "",
      tlp: "",
      attribution_rationale: "",
      intel_assessment: "",
    });
  });
});

describe("changedKeys", () => {
  it("lists the fields that differ, in form order", () => {
    const edited = { ...form, management_text: "Edited", tlp: "RED" };

    expect(changedKeys(edited, form)).toEqual(["tlp", "management_text"]);
  });

  it("lists nothing for an unchanged form", () => {
    expect(changedKeys({ ...form }, form)).toEqual([]);
  });
});

describe("zoneChanges", () => {
  it("sends the changed fields, an emptied actor or TLP as null", () => {
    const edited = { ...form, threat_actor_id: "", tlp: "", attribution_rationale: "" };

    expect(zoneChanges(edited, ["threat_actor_id", "tlp", "attribution_rationale"], true)).toEqual({
      threat_actor_id: null,
      tlp: null,
      attribution_rationale: "",
    });
  });

  it.each([
    [true, { intel_assessment: form.intel_assessment, management_text: form.management_text }],
    [false, { intel_assessment: form.intel_assessment }],
  ])("sends the management text only when the user may finalize it (%s)", (canFinalize, body) => {
    expect(zoneChanges(form, ["intel_assessment", "management_text"], canFinalize)).toEqual(body);
  });
});

describe("zoneRights", () => {
  const rights = (status: TTPStatus, isLead: boolean) => zoneRights({ ...report, raw_status: status }, isLead);

  // [status, the lead?, then the rights: under review, edit, edit attribution, Management has it, finalize]
  const table: [TTPStatus, boolean, [boolean, boolean, boolean, boolean, boolean]][] = [
    ["submitted", false, [true, true, true, false, false]],
    ["submitted", true, [true, true, true, false, true]],
    ["intel_review", false, [true, true, true, false, false]],
    ["intel_review", true, [true, true, true, false, true]],
    ["external_review", false, [true, true, true, false, false]],
    ["with_management", false, [true, false, false, true, false]],
    ["with_management", true, [true, true, false, true, true]],
    ["accepted", false, [false, false, false, true, false]],
    ["accepted", true, [false, false, false, true, false]],
    ["returned", true, [false, false, false, false, false]],
    ["draft", false, [false, false, false, false, false]],
    ["withdrawn", true, [false, false, false, false, false]],
  ];

  it.each(table)("%s (lead: %s) gives %j", (status, isLead, expected) => {
    const r = rights(status, isLead);

    expect([r.underReview, r.canEdit, r.canEditAttribution, r.managementHasIt, r.canFinalize]).toEqual(expected);
  });
});
