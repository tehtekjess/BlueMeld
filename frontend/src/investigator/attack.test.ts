import { describe, expect, it } from "vitest";
import type { Technique, TemplateField } from "@shared/types";
import { nth } from "../test/render";
import techniqueFixture from "../test/fixtures/api/techniques.json";
import tacticFixture from "../test/fixtures/api/tactics.json";
import resolved from "../test/fixtures/api/intel-ttp-template-resolved.json";
import chart from "../test/fixtures/api/workspace-chart.json";
import actors from "../test/fixtures/api/threat-actors.json";
import {
  countTitle,
  describeField,
  filterParams,
  filterValue,
  matrixColumns,
  reportCount,
  requiredLines,
  type Tactic,
} from "./attack";

const techniques = techniqueFixture as Technique[];
const tactics: Tactic[] = tacticFixture;
const fields = resolved.fields as TemplateField[];
const base = nth(techniques, 0);
const field = (key: string) => fields.find((f) => f.key === key)!;
const campaignId = nth(chart.campaigns, 0).id;
const actorId = nth(actors, 1).id;

// From the recorded matrix: a technique under several tactics, a sub-technique the team reported
// on, and one it did not.
const multiTactic = techniques.find((t) => t.tactics.length > 2)!;
const reportedSub = techniques.find((t) => t.is_subtechnique && t.own_count)!;
const quietSub = techniques.find((t) => t.is_subtechnique && !t.own_count && t.tactics.length === 1)!;
const column = (cols: ReturnType<typeof matrixColumns>, shortname: string) =>
  cols.find((c) => c.tactic.shortname === shortname)!.items.map((t) => t.attack_id);

describe("report counts on the matrix", () => {
  it.each([
    { own: 0, sub: 0, count: 0 },
    { own: 1, sub: 0, count: 1 },
    { own: 0, sub: 3, count: 3 },
    { own: 2, sub: 1, count: 3 },
    { own: undefined, sub: undefined, count: 0 },
  ])("counts $own own and $sub sub-technique reports as $count", ({ own, sub, count }) => {
    expect(reportCount({ ...base, own_count: own, sub_count: sub })).toBe(count);
  });

  it.each([
    { own: 1, sub: 0, title: "1 TTP report" },
    { own: 2, sub: 0, title: "2 TTP reports" },
    { own: 0, sub: 1, title: "1 TTP report on its sub-techniques" },
    { own: 0, sub: 2, title: "2 TTP reports on its sub-techniques" },
    { own: 1, sub: 2, title: `3 TTP reports: 1 on ${base.attack_id}, 2 on its sub-techniques` },
    { own: undefined, sub: undefined, title: "0 TTP reports" },
  ])("titles $own own and $sub sub-technique reports as '$title'", ({ own, sub, title }) => {
    expect(countTitle({ ...base, own_count: own, sub_count: sub })).toBe(title);
  });
});

describe("matrix columns", () => {
  const plain = { query: "", showSubs: false };

  it("gives every tactic a column, in the matrix order", () => {
    expect(matrixColumns(tactics, techniques, plain).map((c) => c.tactic.id)).toEqual(tactics.map((t) => t.id));
  });

  it.each(multiTactic.tactics)(`lists ${multiTactic.attack_id}, which has several tactics, under %s`, (tactic) => {
    expect(column(matrixColumns(tactics, techniques, plain), tactic)).toContain(multiTactic.attack_id);
  });

  it("shows a sub-technique the team reported on, and hides the others until asked", () => {
    const cols = matrixColumns(tactics, techniques, plain);

    expect(column(cols, nth(reportedSub.tactics, 0))).toContain(reportedSub.attack_id);
    expect(column(cols, nth(quietSub.tactics, 0))).not.toContain(quietSub.attack_id);
  });

  it("shows every sub-technique when asked", () => {
    const cols = matrixColumns(tactics, techniques, { query: "", showSubs: true });

    expect(column(cols, nth(quietSub.tactics, 0))).toContain(quietSub.attack_id);
  });

  it.each([
    { by: "ID, in any case", query: quietSub.attack_id.toLowerCase() },
    { by: "name, with spaces around it", query: `  ${quietSub.name.toUpperCase()}  ` },
  ])("finds a sub-technique by its $by", ({ query }) => {
    const cols = matrixColumns(tactics, techniques, { query, showSubs: false });

    expect(column(cols, nth(quietSub.tactics, 0))).toContain(quietSub.attack_id);
  });

  it("leaves out techniques that don't match the search", () => {
    const cols = matrixColumns(tactics, techniques, { query: quietSub.attack_id, showSubs: false });

    expect(cols.flatMap((c) => c.items).map((t) => t.attack_id)).toEqual([quietSub.attack_id]);
  });

  it("keeps the columns, empty, when nothing matches", () => {
    const cols = matrixColumns(tactics, techniques, { query: "no such technique", showSubs: true });

    expect(cols).toHaveLength(tactics.length);
    expect(cols.flatMap((c) => c.items)).toEqual([]);
  });

  it("has no columns without tactics", () => {
    expect(matrixColumns([], techniques, plain)).toEqual([]);
  });
});

describe("the report filter in the URL", () => {
  it.each([
    { campaign: campaignId, actor: "", value: `campaign:${campaignId}` },
    { campaign: "", actor: actorId, value: `actor:${actorId}` },
    { campaign: campaignId, actor: actorId, value: `campaign:${campaignId}` },
    { campaign: "", actor: "", value: "" },
  ])("reads campaign '$campaign' and actor '$actor' as '$value'", ({ campaign, actor, value }) => {
    expect(filterValue(campaign, actor)).toEqual(value);
  });

  it.each([
    { value: `campaign:${campaignId}`, params: { campaign: campaignId } },
    { value: `actor:${actorId}`, params: { actor: actorId } },
    { value: "", params: {} },
    { value: "campaign", params: { campaign: "" } },
    { value: "workspace:ws_1", params: {} },
  ])("turns '$value' into the search parameters", ({ value, params }) => {
    expect(filterParams(value)).toEqual(params);
  });
});

describe("what a template field asks for", () => {
  it.each([
    { name: "an IOC observable", f: field("attachment_name"), text: "File · usually an IOC" },
    { name: "several observables", f: field("recipients"), text: "Email address or Account, one or more" },
    { name: "an observable of any type", f: { ...field("sender"), types: [], ioc: false }, text: "Observable" },
    {
      name: "a custom observable type",
      f: { ...field("sender"), types: ["x_named_pipe"], ioc: false },
      text: "Named pipe",
    },
    { name: "a target system", f: field("target"), text: "System: where it landed" },
    { name: "a source system", f: field("source"), text: "System: where it came from" },
    { name: "an affected system", f: field("affected"), text: "System: also affected" },
    { name: "a system with no role", f: { ...field("target"), role: undefined }, text: "System" },
    { name: "evidence of one item", f: field("message"), text: "Evidence: Email or Log" },
    { name: "evidence of two items", f: { ...field("message"), min: 2 }, text: "Evidence: Email or Log, at least 2" },
    {
      name: "evidence of an unknown type",
      f: { ...field("message"), types: ["memory_dump"] },
      text: "Evidence: memory_dump",
    },
    { name: "evidence of any type", f: { ...field("message"), types: undefined }, text: "Evidence" },
    { name: "events with no minimum", f: { ...field("support"), kind: "event", min: undefined }, text: "Events" },
    { name: "one event", f: { ...field("support"), kind: "event", min: 1 }, text: "Events" },
    { name: "two events", f: { ...field("support"), kind: "event", min: 2 }, text: "Events, at least 2" },
    { name: "support of one item", f: field("support"), text: "Events or evidence, at least 1" },
    { name: "support with no minimum", f: { ...field("support"), min: undefined }, text: "Events or evidence" },
    { name: "a choice", f: { ...field("sender"), kind: "enum", options: ["Low", "High"] }, text: "One of: Low, High" },
    { name: "a number with a unit", f: { ...field("sender"), kind: "number", unit: "MB" }, text: "Number (MB)" },
    { name: "a number", f: { ...field("sender"), kind: "number" }, text: "Number" },
    { name: "text", f: { ...field("sender"), kind: "text" }, text: "Text" },
  ] satisfies { name: string; f: TemplateField; text: string }[])("describes $name as '$text'", ({ f, text }) => {
    expect(describeField(f)).toBe(text);
  });
});

describe("the required-fields checklist", () => {
  const required = fields.filter((f) => f.requirement === "required");

  it("folds each one-of group into the place of its first field", () => {
    expect(requiredLines(required).map((l) => l.field.key)).toEqual([
      "attachment_name",
      "sender",
      "recipients",
      "target",
      "support",
    ]);
  });

  it("lists a group's alternatives in template order", () => {
    expect(requiredLines(required).map((l) => l.alternatives?.map((a) => a.key) ?? null)).toEqual([
      ["attachment_name", "attachment_hash"],
      null,
      null,
      ["target", "source"],
      null,
    ]);
  });

  it("treats a group of one field as a single field", () => {
    expect(requiredLines([field("target")])).toEqual([{ field: field("target"), alternatives: null }]);
  });

  it("is empty when nothing is required", () => {
    expect(requiredLines([])).toEqual([]);
  });
});
