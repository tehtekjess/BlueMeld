import { describe, expect, it } from "vitest";
import env from "../../test/fixtures/api/workspace-environment.json";
import { nth } from "../../test/render";
import { FIELDS, HINT, SINGULAR, saveBody, spaceLabel, textOf, type ListKind } from "./fields";

const subnet = nth(env.subnets, 0);
const service = nth(env.services, 0);
const trust = nth(env.trusts, 0);
const baseline = nth(env.baselines, 0);

describe("environment list fields", () => {
  it.each<[ListKind, Record<string, unknown>]>([
    ["subnets", { cidr: "", name: "", band: "blue", notes: "" }],
    ["services", { name: "", system_id: null, port: "", notes: "" }],
    ["trusts", { from_system_id: null, to_system_id: null, label: "", notes: "" }],
    ["baselines", { system_id: null, text: "" }],
  ])("saves every %s field left empty as its type's empty value", (kind, body) => {
    expect(saveBody(FIELDS[kind], {})).toEqual(body);
  });

  it.each<[ListKind, Record<string, unknown>, Record<string, unknown>]>([
    ["subnets", subnet, { cidr: subnet.cidr, name: subnet.name, band: "blue", notes: subnet.notes }],
    [
      "services",
      service,
      { name: service.name, system_id: service.system_id, port: service.port, notes: service.notes },
    ],
    [
      "trusts",
      trust,
      {
        from_system_id: trust.from_system_id,
        to_system_id: trust.to_system_id,
        label: trust.label,
        notes: trust.notes,
      },
    ],
    ["baselines", baseline, { system_id: baseline.system_id, text: baseline.text }],
  ])("saves only the %s list's own fields from a recorded row", (kind, row, body) => {
    expect(saveBody(FIELDS[kind], row as Record<string, string>)).toEqual(body);
  });

  it.each(["red", "grey", "blue"])("saves the space picked for a subnet, %s", (band) => {
    expect(saveBody(FIELDS.subnets, { cidr: "10.9.0.0/16", band }).band).toBe(band);
  });

  it("never sends the subnet's read-only blue flag back", () => {
    expect(saveBody(FIELDS.subnets, { cidr: "10.9.0.0/16", band: "red", is_blue: false })).not.toHaveProperty(
      "is_blue",
    );
  });

  it.each([
    ["blue", "Blue (our network)"],
    ["grey", "Grey (outside)"],
    ["red", "Red (attacker)"],
    ["purple", "purple"],
  ])("names the %s space %j", (band, label) => {
    expect(spaceLabel(band)).toBe(label);
  });

  it("keeps a system that was cleared as no system", () => {
    expect(saveBody(FIELDS.services, { name: "SMB", system_id: null }).system_id).toBeNull();
  });

  it.each<[string | boolean | null | undefined, string]>([
    ["10.4.1.0/24", "10.4.1.0/24"],
    ["", ""],
    [null, ""],
    [undefined, ""],
    [true, ""],
    [false, ""],
  ])("shows %j in a text box as %j", (value, text) => {
    expect(textOf(value)).toBe(text);
  });

  it.each<[ListKind, string]>([
    ["subnets", "subnet"],
    ["services", "service"],
    ["trusts", "trust"],
    ["baselines", "baseline"],
  ])("names one row of %s as a %s", (kind, word) => {
    expect(SINGULAR[kind]).toBe(word);
  });

  it("has no hint above the services list", () => {
    expect(HINT.services).toBeUndefined();
  });
});
