import { describe, expect, it } from "vitest";
import { NO_SPAN, spanBackwards, spanBody, spanInput } from "./span";
import { OTHER_SOURCE, SEARCH_SOURCES, sourceNamed } from "./sources";

describe("the time span searched", () => {
  it("is sent in UTC, an end left open as null", () => {
    expect(spanBody({ from: "2026-10-01T09:00", to: "" })).toEqual({
      span_from: "2026-10-01T09:00:00Z",
      span_to: null,
    });
    expect(spanBody(NO_SPAN)).toEqual({ span_from: null, span_to: null });
  });

  it("shows a stored span in the form's inputs, in UTC", () => {
    expect(spanInput("2026-10-01T09:00:00Z", undefined)).toEqual({ from: "2026-10-01T09:00:00", to: "" });
  });

  it.each([
    ["ends before it starts", { from: "2026-10-02T00:00", to: "2026-10-01T23:59" }, true],
    ["starts and ends at once", { from: "2026-10-02T00:00", to: "2026-10-02T00:00" }, false],
    ["has a start only", { from: "2026-10-02T00:00", to: "" }, false],
    ["has neither end", NO_SPAN, false],
  ])("runs backwards only when it %s", (_case, span, backwards) => {
    expect(spanBackwards(span)).toBe(backwards);
  });
});

describe("where a search was run", () => {
  it("offers the same sources to Add findings and Log a check, ending with Other", () => {
    expect(SEARCH_SOURCES).toEqual([
      "Splunk",
      "CrowdStrike Falcon",
      "Kibana / Elastic",
      "Host analysis",
      "Email",
      OTHER_SOURCE,
    ]);
  });

  it("saves the source picked, or the name typed for Other, trimmed", () => {
    expect(sourceNamed("Kibana / Elastic", "ignored")).toBe("Kibana / Elastic");
    expect(sourceNamed(OTHER_SOURCE, " Zeek ")).toBe("Zeek");
    expect(sourceNamed(OTHER_SOURCE, " ")).toBe("");
  });
});
