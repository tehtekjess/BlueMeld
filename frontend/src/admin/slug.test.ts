import { describe, expect, it } from "vitest";
import { actionKey, stageKey } from "./slug";

describe("action keys", () => {
  it.each([
    ["Block a URL!", "block_a_url"],
    ["  Block -- a URL ", "block_a_url"],
    ["block_ip_firewall", "block_ip_firewall"],
    ["Ünïcode ⚡ only", "n_code_only"],
  ])("slugs %j to %j", (label, key) => {
    expect(actionKey(label)).toBe(key);
  });

  it("falls back to x when nothing of the label is left", () => {
    expect(actionKey("!!! ???")).toBe("x");
  });

  it.each([
    [80, 80],
    [81, 80],
  ])("keeps at most 80 characters of a %i-character label", (length, kept) => {
    expect(actionKey("a".repeat(length))).toHaveLength(kept);
  });
});

describe("stage keys", () => {
  it.each([
    ["Red Team Scoring!", "red_team_scoring"],
    ["  Exercise -- control ", "exercise_control"],
    ["!!!", ""],
  ])("slugs %j to %j", (label, key) => {
    expect(stageKey(label)).toBe(key);
  });

  it.each([
    [40, 40],
    [41, 40],
  ])("keeps at most 40 characters of a %i-character label", (length, kept) => {
    expect(stageKey("j".repeat(length))).toHaveLength(kept);
  });
});
