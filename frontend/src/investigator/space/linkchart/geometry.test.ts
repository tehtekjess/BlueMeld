import { describe, expect, it } from "vitest";
import { coord, half } from "./geometry";

describe("link chart geometry", () => {
  it.each([
    [0, 0],
    [220, 110],
    [-76, -38],
    [7, 3.5],
  ])("halves %d to %d", (length, expected) => {
    expect(half(length)).toBe(expected);
  });

  it.each([
    ["a placed node's coordinate", 42.5, 42.5],
    ["zero", 0, 0],
    ["a negative coordinate", -310, -310],
    ["a node the simulation has not placed", undefined, 0],
    ["a coordinate the simulation lost", Number.NaN, 0],
  ])("reads %s as a number", (_case, value, expected) => {
    expect(coord(value)).toBe(expected);
  });
});
