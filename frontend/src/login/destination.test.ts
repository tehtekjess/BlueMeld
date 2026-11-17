import { afterEach, describe, expect, it } from "vitest";
import { makeMe } from "../test/render";
import { allowedNext, destination, go } from "./destination";
import type { AppKey } from "@shared/types";

const investigatorAndIntel = makeMe({ apps: ["investigator", "intel"] });

afterEach(() => {
  window.history.replaceState({}, "", "/");
});

describe("allowedNext: where ?next= may lead", () => {
  it.each([
    ["no next", ""],
    ["an empty next", "?next="],
    ["a relative path", "?next=intel/queue"],
    ["another site (protocol-relative)", "?next=//evil.example/intel/"],
    ["an absolute URL", "?next=https://evil.example/intel/"],
    ["another site (a backslash, which URL parsing reads as a slash)", "?next=/%5Cevil.example/intel/"],
    ["another site (a tab, which URL parsing drops)", "?next=/%09/evil.example/intel/"],
    ["a script URL", "?next=javascript:alert(1)"],
    ["the site root", "?next=/"],
    ["a path outside every area", "?next=/elsewhere/page"],
    ["an area the user may not open", "?next=/admin/users"],
  ])("refuses %s", (_case, search) => {
    expect(allowedNext(investigatorAndIntel, search)).toBeNull();
  });

  it.each([
    ["/intel/queue", "?next=/intel/queue"],
    ["/app/w/blue-1", "?next=/app/w/blue-1"],
    ["/intel/queue?tab=new", "?next=%2Fintel%2Fqueue%3Ftab%3Dnew"],
  ])("allows %s, inside an area the user may open", (expected, search) => {
    expect(allowedNext(investigatorAndIntel, search)).toBe(expected);
  });
});

describe("destination: where to go without asking", () => {
  it("prefers an allowed ?next= to the user's only area", () => {
    const intelOnly = makeMe({ apps: ["intel"] });

    expect(destination(intelOnly, "?next=/intel/overlaps")).toBe("/intel/overlaps");
  });

  it.each([
    ["investigator", "/app/"],
    ["intel", "/intel/"],
    ["management", "/management/"],
    ["gold", "/gold/"],
    ["admin", "/admin/"],
  ] as [AppKey, string][])("sends a user whose only area is %s to %s", (app, path) => {
    expect(destination(makeMe({ apps: [app] }), "")).toBe(path);
  });

  it("sends a user with one area there when ?next= leads elsewhere", () => {
    expect(destination(makeMe({ apps: ["gold"] }), "?next=/admin/")).toBe("/gold/");
  });

  it("asks a user with several areas (no destination)", () => {
    expect(destination(investigatorAndIntel, "")).toBeNull();
  });

  it("has no destination for a user with no areas", () => {
    expect(destination(makeMe({ apps: [] }), "?next=/app/")).toBeNull();
  });
});

describe("go", () => {
  it("navigates, keeping the sign-in page in the history", () => {
    const before = window.history.length;

    go("#signed-in");

    expect(window.location.hash).toBe("#signed-in");
    expect(window.history.length).toBe(before + 1);
  });

  it("replaces the sign-in page in the history when asked", () => {
    const before = window.history.length;

    go("#signed-in", true);

    expect(window.location.hash).toBe("#signed-in");
    expect(window.history.length).toBe(before);
  });
});
