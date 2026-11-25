import { describe, expect, it } from "vitest";
import { wordDiff } from "./wordDiff";

describe("What a change to the working theory changes, word by word", () => {
  it("marks the words added at the end", () => {
    expect(wordDiff("The actor is in.", "The actor is in. It holds two passwords.")).toEqual([
      { text: "The actor is in. ", kind: "same" },
      { text: "It holds two passwords.", kind: "add" },
    ]);
  });

  it("marks a word replaced as removed, then added", () => {
    expect(wordDiff("It reached FS-01 first.", "It reached FS-02 first.")).toEqual([
      { text: "It reached ", kind: "same" },
      { text: "FS-01 ", kind: "del" },
      { text: "FS-02 ", kind: "add" },
      { text: "first.", kind: "same" },
    ]);
  });

  it("gives the new text back when the kept and added parts are joined", () => {
    const after = "Using j.moreno's account, the actor reached FS-01 and FS-02.";
    const parts = wordDiff("Using an account, the actor reached FS-01.", after);

    expect(
      (parts ?? [])
        .filter((p) => p.kind !== "del")
        .map((p) => p.text)
        .join(""),
    ).toBe(after);
  });

  it("compares words, not the spaces between them", () => {
    expect(wordDiff("one  two", "one two")).toEqual([{ text: "one two", kind: "same" }]);
  });

  it("compares two theories at the length limit", () => {
    const long = Array.from({ length: 700 }, (_, i) => `w${i}`).join(" ");

    expect(wordDiff(long, `${long} more`)?.at(-1)).toEqual({ text: "more", kind: "add" });
  });

  it("claims nothing about texts too long to compare quickly", () => {
    const long = Array.from({ length: 1100 }, (_, i) => `w${i}`).join(" ");

    expect(wordDiff(long, `${long} more`)).toBeNull();
  });
});
