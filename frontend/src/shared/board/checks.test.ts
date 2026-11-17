import { describe, expect, it } from "vitest";
import cards from "../../test/fixtures/api/investigation-cards.json";
import type { Card, CheckMeta } from "../types";
import { checkMeta, checksOf, checkWhere, outcomeText, searchOf, spanText } from "./checks";

const recorded = cards as unknown as Card[];
const [found, blocked] = recorded.filter((c) => c.kind === "check");
const note = recorded.find((c) => c.kind === "note")!;

const nothing: CheckMeta = {
  platform: "Splunk",
  query: "",
  span_from: null,
  span_to: null,
  data_source: "",
  outcome: "nothing_found",
  reason: null,
  reason_text: "",
};

describe("a check's details", () => {
  it("reads a recorded check", () => {
    expect(checkMeta(found!)).toEqual({
      platform: "Splunk",
      query: found!.meta.query,
      span_from: "2026-09-14T13:58:40Z",
      span_to: "2026-09-21T16:58:40Z",
      data_source: "proxy logs",
      outcome: "nothing_found",
      reason: null,
      reason_text: "",
    });
  });

  it.each([
    ["a note", { kind: "note", meta: { outcome: "nothing_found" } }],
    ["a check without an outcome", { kind: "check", meta: { platform: "Splunk" } }],
    ["a check with an unknown outcome", { kind: "check", meta: { outcome: "found_it" } }],
  ] as const)("has none for %s", (_case, card) => {
    expect(checkMeta(card)).toBeUndefined();
  });

  it("reads missing or mistyped fields as empty, and an unknown reason as none", () => {
    const card = { kind: "check", meta: { outcome: "could_not_check", platform: 3, reason: "lazy" } } as const;

    expect(checkMeta(card)).toEqual({ ...nothing, platform: "", outcome: "could_not_check" });
  });

  it("picks the checks out of a board's cards, in order", () => {
    expect(checksOf([note, found!, note, blocked!]).map((c) => c.card.id)).toEqual([found!.id, blocked!.id]);
  });
});

describe("what came of a check", () => {
  it.each([
    ["nothing found", nothing, "Nothing found"],
    [
      "no telemetry",
      { ...nothing, outcome: "could_not_check", reason: "no_telemetry" },
      "Couldn't check: no telemetry",
    ],
    ["no data", { ...nothing, outcome: "could_not_check", reason: "no_data" }, "Couldn't check: no data"],
    ["no access", { ...nothing, outcome: "could_not_check", reason: "no_access" }, "Couldn't check: no access"],
    ["another reason", { ...nothing, outcome: "could_not_check", reason: "other", reason_text: "x" }, "Couldn't check"],
  ] as const)("says %s", (_case, check, text) => {
    expect(outcomeText(check)).toBe(text);
  });
});

describe("the time span searched", () => {
  it.each([
    ["both ends", "2026-10-01T09:00:00Z", "2026-10-02T17:45:30Z", "2026-10-01 09:00Z to 2026-10-02 17:45Z"],
    ["a start only", "2026-10-01T09:00:00Z", null, "from 2026-10-01 09:00Z"],
    ["an end only", null, "2026-10-02T17:45:00Z", "until 2026-10-02 17:45Z"],
    ["neither", null, null, ""],
  ])("names %s to the minute in UTC", (_case, from, to, text) => {
    expect(spanText(from, to)).toBe(text);
  });

  it("says where a check looked, with its platform for a list", () => {
    const check = { ...nothing, data_source: "proxy logs", span_from: "2026-10-01T09:00:00Z" };

    expect(checkWhere(check)).toBe("proxy logs · from 2026-10-01 09:00Z");
    expect(checkWhere(check, { platform: true })).toBe("Splunk · proxy logs · from 2026-10-01 09:00Z");
    expect(checkWhere(nothing)).toBe("");
  });
});

describe("a query's search", () => {
  it.each([
    ["https", "https://kibana.example/app/discover", "https://kibana.example/app/discover"],
    ["http in capitals", "HTTP://kibana.example:5601/", "HTTP://kibana.example:5601/"],
    ["javascript", "javascript:alert(1)", undefined],
    ["a bare host", "kibana.example/app", undefined],
    ["a number", 3, undefined],
  ])("opens a link that is %s only when it is http or https", (_case, link, opened) => {
    expect(searchOf({ link }).link).toBe(opened);
  });

  it("gives the span it searched", () => {
    expect(searchOf({ span_to: "2026-10-02T17:45:00Z" })).toEqual({ span: "until 2026-10-02 17:45Z", link: undefined });
  });
});
