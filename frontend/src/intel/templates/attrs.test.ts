import { describe, expect, it } from "vitest";
import { typeLabel } from "@shared/observables/labels";
import { asList, asNumber, asText, ATTRS, attrText, defaultFor, type Attr } from "./attrs";

const attrOf = (label: string): Attr => ATTRS.find((a) => a.label === label)!;

describe("attrText", () => {
  it.each([
    [
      "observable types by their labels",
      "Observable types",
      ["ip", "email"],
      `${typeLabel("ip")}, ${typeLabel("email")}`,
    ],
    ["other lists as they are", "Options", ["High", "Low"], "High, Low"],
    ["an empty list as none", "Options", [], "none"],
    ["true as yes", "IOC hint", true, "yes"],
    ["false as no", "Several values", false, "no"],
    ["a kind by its label", "Kind", "support", "Events or evidence"],
    ["a kind the editor does not know as it is", "Kind", "graph", "graph"],
    ["a number as digits", "Minimum", 2, "2"],
    ["text as it is", "Help", "Where it landed.", "Where it landed."],
  ])("shows %s", (_case, label, value, text) => {
    expect(attrText(attrOf(label), value)).toBe(text);
  });
});

describe("defaultFor", () => {
  it.each([
    ["IOC hint", true],
    ["Minimum", 1],
    ["Options", []],
    ["Observable types", []],
    ["Subtypes", []],
    ["Kind", "observable"],
    ["Requirement", "recommended"],
    ["System role", "affected"],
    ["Help", ""],
  ])("starts %s at %j", (label, value) => {
    expect(defaultFor(attrOf(label))).toEqual(value);
  });
});

describe("value narrowing", () => {
  it.each([
    ["text", asText, "x", "x"],
    ["text from a number", asText, 1, undefined],
    ["a number", asNumber, 3, 3],
    ["a number from text", asNumber, "3", undefined],
    ["a list", asList, ["a"], ["a"]],
    ["a list from null", asList, null, undefined],
  ])("reads %s", (_case, read: (v: never) => unknown, value, out) => {
    expect(read(value as never)).toEqual(out);
  });
});
