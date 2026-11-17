import { describe, expect, it } from "vitest";
import { endpointBody, guessEndpoint, guessTypes, observableBody } from "./endpoints";
import systems from "../../../test/fixtures/api/workspace-systems.json";
import observables from "../../../test/fixtures/api/investigation-observables.json";

const system = systems.find((s) => s.kind === "host")!;
const ip = observables.find((o) => o.type === "ip")!;

describe("typed observable guesses", () => {
  it("offers the best guess first and other types after it, one per type", () => {
    const g = guessTypes("cdn-update-service.net");
    expect(g[0]?.type).toBe("domain");
    expect(new Set(g.map((x) => x.type)).size).toBe(g.length);
    expect(g.length).toBeLessThanOrEqual(3);
  });

  it("keeps to the allowed types, and falls back to the first allowed one", () => {
    expect(guessTypes("10.4.2.13", ["ip", "host"]).every((x) => ["ip", "host"].includes(x.type))).toBe(true);
    expect(guessTypes("10.4.2.13", ["ip", "host"])[0]?.type).toBe("ip");
    expect(guessTypes("something odd", ["user"])).toEqual([
      { type: "user", subtype: null, value: "something odd", raw: "something odd" },
    ]);
    expect(guessTypes("   ")).toEqual([]);
  });
});

describe("request bodies for picked values", () => {
  it("sends a picked system by id, and a typed endpoint by type and value", () => {
    expect(endpointBody({ system_id: system.id, label: system.label, band: "blue" })).toEqual({ system_id: system.id });
    expect(endpointBody({ type: "host", value: "WKS-NEW-01", raw: "wks-new-01" })).toEqual({
      type: "host",
      value: "WKS-NEW-01",
    });
    expect(endpointBody(null)).toBeNull();
  });

  it("sends a board observable by id, and a typed one by type, subtype and value", () => {
    expect(observableBody({ observable_id: ip.id, type: ip.type, subtype: ip.subtype, value: ip.value })).toEqual({
      observable_id: ip.id,
    });
    expect(observableBody({ type: ip.type, subtype: ip.subtype, value: ip.value })).toEqual({
      type: ip.type,
      subtype: ip.subtype,
      value: ip.value,
    });
    expect(observableBody(null)).toBeNull();
  });
});

describe("guessEndpoint", () => {
  it("takes the best guess for a typed endpoint", () => {
    expect(guessEndpoint("10.4.2.13")).toEqual(expect.objectContaining({ type: "ip", value: "10.4.2.13" }));
  });

  it("has no guess for blank text", () => {
    expect(guessEndpoint("  ")).toBeNull();
  });
});
