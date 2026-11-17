import { describe, expect, it } from "vitest";
import type { FindingsPreview } from "@shared/types";
import { checkBody, checkReady, emptyCheck } from "./checkDraft";
import { EMPTY_FORM, findingsBody, formReady, nothingFoundBody, nothingReady } from "./findingsDraft";

const ready = { ...emptyCheck(), what: "Beacons from other hosts" };
const PREVIEW: FindingsPreview = { observables: [], events: [], evidence_type: "log", caption: "Log excerpt" };

describe("Log a check's form", () => {
  it("starts on the first search source, as Add findings does", () => {
    expect(emptyCheck()).toMatchObject({ platform: "Splunk", otherPlatform: "", outcome: "nothing_found" });
  });

  it.each([
    ["what was checked", { what: " " }],
    ["the name of another platform", { platform: "Other", otherPlatform: " " }],
    ["the words for another reason", { outcome: "could_not_check", reason: "other", reasonText: " " }],
    ["a span that runs forwards", { span: { from: "2026-10-02T00:00", to: "2026-10-01T00:00" } }],
  ] as const)("needs %s", (_case, changes) => {
    expect(checkReady({ ...ready, ...changes })).toBe(false);
  });

  it("is ready with what was checked and where, and a reason other than Other needs no words", () => {
    expect(checkReady(ready)).toBe(true);
    expect(checkReady({ ...ready, outcome: "could_not_check", reason: "no_access" })).toBe(true);
  });

  it("sends the name typed for another platform", () => {
    expect(checkBody({ ...ready, platform: "Other", otherPlatform: " Zeek " }).platform).toBe("Zeek");
  });

  it("sends a reason, and its words, only for a check that couldn't be run", () => {
    const leftOver = { ...ready, reason: "no_telemetry", reasonText: " No sensor there " } as const;

    expect(checkBody(leftOver)).toMatchObject({ outcome: "nothing_found", reason: null, reason_text: "" });
    expect(checkBody({ ...leftOver, outcome: "could_not_check" })).toMatchObject({
      reason: "no_telemetry",
      reason_text: "No sensor there",
    });
  });
});

describe("Add findings: the search and I found nothing", () => {
  const searched = {
    ...EMPTY_FORM,
    query: "index=proxy",
    span: { from: "2026-10-01T00:00", to: "" },
    link: " https://s/ ",
  };

  it("sends the span and the link with a query only", () => {
    expect(findingsBody({ ...searched, text: "x" }, PREVIEW, { values: {}, events: [] })).toMatchObject({
      span_from: "2026-10-01T00:00:00Z",
      span_to: null,
      link: "https://s/",
    });
    expect(findingsBody({ ...searched, query: " ", text: "x" }, PREVIEW, { values: {}, events: [] })).toMatchObject({
      span_from: null,
      span_to: null,
      link: "",
    });
  });

  it("won't review findings whose search runs backwards", () => {
    const backwards = { ...searched, text: "x", span: { from: "2026-10-02T00:00", to: "2026-10-01T00:00" } };

    expect(formReady(backwards)).toBe(false);
    expect(formReady({ ...backwards, query: "" })).toBe(true); // without a query the span isn't sent
  });

  it("logs what was looked for, where, as a check that found nothing", () => {
    const form = { ...searched, nothingFound: true, lookedFor: " Beacons ", dataSource: " proxy logs " };

    expect(nothingReady(form)).toBe(true);
    expect(nothingReady({ ...form, lookedFor: "" })).toBe(false);
    expect(nothingFoundBody(form)).toEqual({
      what: "Beacons",
      platform: "Splunk",
      query: "index=proxy",
      span_from: "2026-10-01T00:00:00Z",
      span_to: null,
      data_source: "proxy logs",
      outcome: "nothing_found",
      reason: null,
      reason_text: "",
    });
  });
});
