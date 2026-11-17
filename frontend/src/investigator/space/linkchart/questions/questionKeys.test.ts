import { describe, expect, it } from "vitest";
import { questionKeys } from "./questionKeys";

describe("question query keys", () => {
  it.each([
    ["the questions", questionKeys.list, ["questions", "ws_a"]],
    ["the people a question can be for", questionKeys.people, ["question-people", "ws_a"]],
    ["the questions reviews sent back", questionKeys.returned, ["questions-returned", "ws_a"]],
  ])("keys %s per workspace", (_case, key, expected) => {
    expect(key("ws_a")).toEqual(expected);
    expect(key("ws_b")).not.toEqual(expected);
  });

  it("keeps the three apart, so refreshing one leaves the others", () => {
    const keys = [questionKeys.list("ws_a"), questionKeys.people("ws_a"), questionKeys.returned("ws_a")];

    expect(new Set(keys.map((k) => k[0])).size).toBe(3);
  });
});
