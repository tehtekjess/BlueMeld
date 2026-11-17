import { describe, expect, it } from "vitest";
import baseElements from "./base-elements.css?raw";

describe("shared stylesheets", () => {
  it("loads every stylesheet the bundles share", async () => {
    // Each bundle's entry imports this module; a stylesheet that is missing or renamed fails the import.
    await expect(import("./index")).resolves.toBeDefined();
  });

  it("lets a `row wrap` wrap its items (regression: no rule matched the pair, so those rows never wrapped)", () => {
    expect(baseElements).toMatch(/^\.row\.wrap\s*\{[^}]*\bflex-wrap:\s*wrap;/m);
  });
});
