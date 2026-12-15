import { describe, expect, it } from "vitest";
import { passwordProblems, plainHttpFromAfar, slugProblem, suggestSlug } from "./setupForm";

describe("the organization's short name", () => {
  it.each([
    ["Halcyon Health", "halcyon-health"],
    ["  ACME — Incident 42 ", "acme-incident-42"],
    ["!!!", ""],
  ])("suggests a slug for %j as the server makes one: %j", (name, slug) => {
    expect(suggestSlug(name)).toBe(slug);
  });

  it("keeps a suggestion from a long name within the server's 80 characters, with no hyphen at the end", () => {
    const slug = suggestSlug(`${"a".repeat(79)} b`);
    expect(slug.length).toBeLessThanOrEqual(80);
    expect(slug.endsWith("-")).toBe(false);
  });

  it("accepts lower-case words joined by single hyphens, and says why it refuses anything else", () => {
    expect(slugProblem("halcyon-health")).toBeNull();
    expect(slugProblem("Halcyon_Health!")).toBe(
      "A short name uses only lower-case letters and digits, joined by single hyphens, like halcyon-health.",
    );
    expect(slugProblem("a--b")).not.toBeNull();
    expect(slugProblem("")).toBe("Give the organization a short name.");
  });
});

describe("the first admin's password", () => {
  it("asks for 12 characters first, then for the same password twice", () => {
    expect(passwordProblems({ password: "harbor-07", confirm: "harbor-07" }).password).toMatch(
      /^The password is too short: use at least 12 characters\./,
    );
    expect(passwordProblems({ password: "copper kettle harbor", confirm: "copper kettle harbour" })).toEqual({
      confirm: "The two passwords are different. Type the same password in both boxes.",
    });
    expect(passwordProblems({ password: "copper kettle harbor", confirm: "copper kettle harbor" })).toEqual({});
  });
});

describe("the plain-HTTP warning", () => {
  it.each([
    ["http:", "10.20.0.15", true],
    ["http:", "bluemeld.corp.example", true],
    ["https:", "bluemeld.corp.example", false],
    ["http:", "localhost", false],
    ["http:", "127.0.0.1", false],
    ["http:", "[::1]", false],
  ])("over %s from %s: %s", (protocol, hostname, warns) => {
    expect(plainHttpFromAfar({ protocol, hostname })).toBe(warns);
  });
});
