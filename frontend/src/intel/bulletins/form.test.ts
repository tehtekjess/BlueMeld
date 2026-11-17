import { describe, expect, it } from "vitest";
import { EMPTY_FORM, sameForm, toBody, toForm } from "./form";
import bulletinSample from "../../test/fixtures/api/intel-bulletin.json";
import reports from "../../test/fixtures/api/intel-ttp-reports-accepted.json";
import type { Bulletin } from "@shared/types";

const recorded = bulletinSample as unknown as Bulletin;

describe("bulletin form", () => {
  it("reads a recorded bulletin into the form", () => {
    const form = toForm(recorded);

    expect(form.title).toBe(recorded.title);
    expect(form.indicators).toEqual(recorded.indicators);
    expect(form.all_workspaces).toBe(true);
    expect(form.name_source).toBe(false);
    expect(form.source_ttp_report_ids).toEqual([]);
  });

  it.each([
    ["a legacy indicator's kind", { kind: "domain", type: "", value: "evil.example" }, "domain"],
    ["IP when neither type nor kind is set", { type: "", value: "192.0.2.1" }, "ip"],
  ])("takes %s as the indicator type", (_what, indicator, type) => {
    const form = toForm({ ...recorded, indicators: [indicator] });

    expect(form.indicators).toEqual([{ type, subtype: null, value: indicator.value, note: "" }]);
  });

  it("fills the optional fields an older bulletin lacks", () => {
    const old: Bulletin = {
      ...recorded,
      all_workspaces: undefined,
      workspace_ids: undefined,
      name_source: undefined,
      source_note: null,
      sources: undefined,
    };

    const form = toForm(old);

    expect(form).toMatchObject({
      all_workspaces: true,
      workspace_ids: [],
      name_source: false,
      source_note: "",
      source_ttp_report_ids: [],
    });
  });

  it("reads the source report ids from the sources", () => {
    const sources = reports.map(({ id, key, number, title, workspace_id }) => ({
      id,
      key,
      number,
      title,
      workspace_id,
    }));

    expect(toForm({ ...recorded, sources }).source_ttp_report_ids).toEqual(reports.map((r) => r.id));
  });

  it("drops indicators whose value is blank", () => {
    const form = {
      ...EMPTY_FORM,
      indicators: [
        { type: "ip", value: " " },
        { type: "ip", value: "192.0.2.1" },
      ],
    };

    expect(toBody(form, false).indicators).toEqual([{ type: "ip", value: "192.0.2.1" }]);
  });

  it.each([
    ["the lead", true, { name_source: true }],
    ["an analyst", false, {}],
  ])("sends the source choice only for %s", (_who, isLead, extra) => {
    const body = toBody({ ...EMPTY_FORM, name_source: true }, isLead);

    expect(body).toEqual({
      title: "",
      body: "",
      what_to_look_for: "",
      target_class: "",
      technique_ids: [],
      indicators: [],
      tlp: "GREEN",
      all_workspaces: true,
      workspace_ids: [],
      source_note: "",
      source_ttp_report_ids: [],
      ...extra,
    });
  });

  it("tells equal forms from different ones", () => {
    expect(sameForm(toForm(recorded), toForm(recorded))).toBe(true);
    expect(sameForm(toForm(recorded), { ...toForm(recorded), tlp: "RED" })).toBe(false);
  });
});
