import { describe, expect, it } from "vitest";
import hub from "../../test/fixtures/api/system-hub.json";
import { guessIdType, ID_TYPES, isIdType, SYSTEM_KIND_LABEL, SYSTEM_KINDS } from "./kinds";

const hostname = hub.identifiers.find((i) => i.type === "host")!.value;
const address = hub.identifiers.find((i) => i.type === "ip")!.value;

describe("identifier types", () => {
  it.each(ID_TYPES.map((t) => t.value))("accepts %s as a type that names a system", (type) => {
    expect(isIdType(type)).toBe(true);
  });

  it.each([["url"], ["email"], ["hash"], ["HOST"], [""], [undefined]])(
    "refuses %j as a type that names a system",
    (type) => {
      expect(isIdType(type)).toBe(false);
    },
  );

  it.each([
    [hostname, "host"],
    [address, "ip"],
    [`  ${address}  `, "ip"],
    ["2001:db8::17", "ip"],
    ["cdn-update-service.net", "domain"],
    ["00:1a:2b:3c:4d:5e", "mac"],
  ])("guesses that %j is a %s", (value, type) => {
    expect(guessIdType(value)).toBe(type);
  });

  it.each([[""], ["   "], ["not a known shape at all"]])("falls back to a hostname for %j", (value) => {
    expect(guessIdType(value)).toBe("host");
  });
});

describe("system kinds", () => {
  it("names every kind, in the order the menus list them", () => {
    expect(SYSTEM_KINDS.map((k) => SYSTEM_KIND_LABEL[k])).toEqual([
      "Host",
      "Virtual machine",
      "Container",
      "Network device",
      "Service",
      "Unknown",
    ]);
  });
});
