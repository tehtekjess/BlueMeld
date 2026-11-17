import { describe, expect, it } from "vitest";
import { arStatusClass, versionStateClass } from "./status";

describe("action-request status badge", () => {
  it.each([
    ["executed", "badge-ok"],
    ["failed", "badge-danger"],
    ["denied", "badge-danger"],
    ["declined", "badge-danger"],
    ["returned", "badge-warn"],
    ["approved", "badge-info"],
    ["endorsed", "badge-intel"],
    ["raised", "badge-accent"],
    ["cancelled", "badge-accent"],
  ])("shows %s as %s", (status, cls) => {
    expect(arStatusClass(status)).toBe(cls);
  });
});

describe("version state badge", () => {
  it.each([
    ["accepted", "badge-ok"],
    ["pending", "badge-info"],
    ["recalled", "badge-danger"],
    ["superseded", "badge-outline"],
    ["returned", "badge-warn"],
    ["withdrawn", "badge-warn"],
  ])("shows %s as %s", (state, cls) => {
    expect(versionStateClass(state)).toBe(cls);
  });
});
