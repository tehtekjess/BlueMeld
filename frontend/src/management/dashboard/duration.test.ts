import { describe, expect, it } from "vitest";
import { duration } from "./duration";

const MIN = 60;
const HOUR = 60 * MIN;

describe("time to accept", () => {
  it.each([
    { seconds: null, text: "—" },
    { seconds: undefined, text: "—" },
    { seconds: 0, text: "0 m" },
    { seconds: 29, text: "0 m" },
    { seconds: 59 * MIN, text: "59 m" },
    { seconds: 59 * MIN + 30, text: "1 h 0 m" },
    { seconds: HOUR, text: "1 h 0 m" },
    { seconds: 3 * HOUR + 20 * MIN, text: "3 h 20 m" },
    { seconds: 47 * HOUR + 59 * MIN, text: "47 h 59 m" },
    { seconds: 48 * HOUR, text: "2 d 0 h" },
    { seconds: 52 * HOUR + 10 * MIN, text: "2 d 4 h" },
  ])("reads $seconds seconds as $text", ({ seconds, text }) => {
    expect(duration(seconds)).toBe(text);
  });
});
