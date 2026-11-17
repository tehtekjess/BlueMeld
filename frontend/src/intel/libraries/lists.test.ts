import { describe, expect, it } from "vitest";
import { placeholderProblem } from "./lists";

describe("placeholderProblem: the question bank's placeholders, as the server checks them", () => {
  it.each(["{host2}", "{data-source}", "{ip.addr}", "{hôte}", "{hostname}"])(
    "finds %s, which the coach can't fill",
    (p) => {
      expect(placeholderProblem([{ question: `What about ${p}?` }])).toMatch(`The coach can't fill ${p}.`);
    },
  );

  it("passes the placeholders the coach fills, and a question with none", () => {
    expect(
      placeholderProblem([{ question: "Did {account} sign in on {host} at {time}?" }, { question: "Why?" }]),
    ).toBeNull();
  });
});
