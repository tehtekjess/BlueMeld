import { afterEach, describe, expect, it } from "vitest";
import { classify, menu, normalize, storable } from "./classify";
import { allTypes, customTypes, groupOf, identifiesSystem, obsLabel, registerCustomTypes, typeLabel } from "./labels";

afterEach(() => registerCustomTypes([]));

describe("custom observable types", () => {
  it("join the Other group with no guesses of their own", () => {
    registerCustomTypes([{ key: "x_mutex", label: "Mutex" }]);
    const other = menu("Global\\WilStaging_02").find((g) => g.key === "other")!;
    expect(other.items.map((i) => i.type)).toEqual(["cve", "x_mutex"]);
    expect(classify("Global\\WilStaging_02").some((c) => c.type === "x_mutex")).toBe(false);
    expect(storable("x_mutex")).toBe(true);
    expect(normalize("x_mutex", "  Global\\WilStaging_02 ")).toBe("Global\\WilStaging_02");
    expect([typeLabel("x_mutex"), obsLabel("x_mutex", "custom")]).toEqual(["Mutex", "Mutex"]);
    expect(allTypes().find((t) => t.key === "x_mutex")?.custom).toBe(true);
  });

  it("replace, add, and never shadow a built-in type", () => {
    registerCustomTypes([{ key: "x_mutex", label: "Mutex" }]);
    registerCustomTypes([{ key: "x_named_pipe", label: "Named pipe" }], false);
    expect(customTypes().map((t) => t.key)).toEqual(["x_mutex", "x_named_pipe"]);
    registerCustomTypes([
      { key: "x_named_pipe", label: "SMB named pipe" },
      { key: "ip", label: "Not an IP" },
    ]);
    expect(customTypes()).toEqual([{ key: "x_named_pipe", label: "SMB named pipe" }]);
    expect(typeLabel("ip")).toBe("IP address");
    expect(typeLabel("x_mutex")).toBe("Mutex"); // not loaded here: read from the key
    expect(obsLabel("x_beacon_config_key", "custom")).toBe("Beacon config key");
  });
});

describe("type labels", () => {
  it.each<[string | null | undefined, string]>([
    [null, "—"],
    [undefined, "—"],
    ["", "—"],
    ["ip", "IP address"],
    ["x_beacon_config", "Beacon config"],
    ["no_such_type", "no_such_type"],
  ])("names %j %j", (type, expected) => {
    expect(typeLabel(type)).toBe(expected);
  });

  it.each([
    ["ip", "Address"],
    ["hash", "Hash"],
    ["no_such_type", "Other"],
  ])("puts %s in the group %s", (type, group) => {
    expect(groupOf(type)).toBe(group);
  });

  it.each([
    ["host", true],
    ["ip", true],
    ["hash", false],
    ["no_such_type", false],
  ])("knows whether %s can name a system: %s", (type, expected) => {
    expect(identifiesSystem(type)).toBe(expected);
  });

  it("labels a subtype precisely, and an unknown type from its key", () => {
    expect(obsLabel("user", "domain_account")).toBe("DOMAIN\\user");
    expect(obsLabel("x_named_pipe")).toBe("Named pipe");
  });
});
