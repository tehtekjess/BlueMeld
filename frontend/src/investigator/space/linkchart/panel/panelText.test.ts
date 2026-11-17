import { describe, expect, it } from "vitest";
import type { IocState } from "@shared/types";
import { nth } from "../../../../test/render";
import { ctxFor, namedGroup, recordedChart, recordedQuestions, unnamedGroup } from "../chartTestKit";
import {
  CONFIDENCE_OPTIONS,
  confidenceBadge,
  iocBadge,
  iocLabel,
  linkedBy,
  questionsAbout,
  ttpStatusBadge,
} from "./panelText";

describe("panel words", () => {
  it("offers the campaign confidences weakest first, capitalised", () => {
    expect(CONFIDENCE_OPTIONS).toEqual([
      { value: "suspected", label: "Suspected" },
      { value: "likely", label: "Likely" },
      { value: "confirmed", label: "Confirmed" },
    ]);
  });

  it.each([
    ["high", "badge-ok"],
    ["medium", "badge-warn"],
    ["low", ""],
    [null, ""],
  ] as const)("styles a board's %s confidence as %j", (confidence, expected) => {
    expect(confidenceBadge(confidence)).toBe(expected);
  });

  it.each([
    ["accepted", "badge-ok"],
    ["returned", "badge-danger"],
    ["draft", ""],
    ["with_management", ""],
  ])("styles a TTP report %s as %j", (status, expected) => {
    expect(ttpStatusBadge(status)).toBe(expected);
  });

  it.each<[IocState, string, string]>([
    ["yes", "IOC", "badge-danger"],
    ["candidate", "IOC candidate", "badge-warn"],
    ["no", "not an IOC", ""],
    ["unassessed", "not assessed", ""],
  ])("names an observable's IOC state %s", (ioc, label, badge) => {
    expect(iocLabel(ioc)).toBe(label);
    expect(iocBadge(ioc)).toBe(badge);
  });
});

describe("panel lookups", () => {
  it("lists what joins a group: its shared observables", () => {
    const data = recordedChart();
    const ctx = ctxFor(data);

    expect(
      linkedBy(
        ctx,
        ctx.view.groups.find((x) => x.id === unnamedGroup(data).id)!,
      ),
    ).toBe("192.0.2.200, d.ortiz");
  });

  it("says people's links join a group that shares no observable", () => {
    const data = recordedChart();
    const g = namedGroup(data);
    const linkedOnly = { ...data, groups: data.groups.map((x) => (x.id === g.id ? { ...x, observable_ids: [] } : x)) };
    const ctx = ctxFor(linkedOnly);

    expect(
      linkedBy(
        ctx,
        ctx.view.groups.find((x) => x.id === g.id)!,
      ),
    ).toBe("links set by people");
  });

  it("finds every question about an anchor, open or not", () => {
    const q = nth(recordedQuestions, 0);

    expect(questionsAbout(ctxFor(recordedChart()), `${q.anchor.kind}:${q.anchor.id}`)).toEqual([q]);
  });

  it("finds no questions about something nobody asked about", () => {
    expect(questionsAbout(ctxFor(recordedChart()), "investigation:inv_unasked")).toEqual([]);
  });
});
