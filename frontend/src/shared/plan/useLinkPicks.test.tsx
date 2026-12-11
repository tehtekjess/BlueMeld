import { describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useLinkPicks } from "./useLinkPicks";

function picks(linked: string[]) {
  return renderHook(({ now }) => useLinkPicks(now), { initialProps: { now: linked } });
}

describe("What a checklist of links shows ticked", () => {
  it("starts with what is linked, and would change nothing", () => {
    const { result } = picks(["a", "b"]);

    expect([...result.current.chosen]).toEqual(["a", "b"]);
    expect(result.current.change).toEqual({ add: [], remove: [] });
    expect(result.current.changed).toBe(false);
  });

  it("sends only what was ticked and unticked", () => {
    const { result } = picks(["a", "b"]);

    act(() => result.current.choose(new Set(["a", "b", "c"])));
    act(() => result.current.choose(new Set(["b", "c"])));

    expect(result.current.change).toEqual({ add: ["c"], remove: ["a"] });
    expect(result.current.changed).toBe(true);
  });

  it("changes nothing once what was changed is put back", () => {
    const { result } = picks(["a"]);

    act(() => result.current.choose(new Set(["a", "b"])));
    act(() => result.current.choose(new Set(["a"])));

    expect(result.current.changed).toBe(false);
  });

  it("follows what someone else links and unlinks meanwhile, but for what the reader changed", () => {
    const { result, rerender } = picks(["a", "b"]);
    act(() => result.current.choose(new Set(["b", "c"]))); // a unticked, c ticked

    rerender({ now: ["a", "d"] }); // b unlinked and d linked elsewhere

    expect([...result.current.chosen].sort()).toEqual(["c", "d"]);
    expect(result.current.change).toEqual({ add: ["c"], remove: ["a"] });
  });

  it("changes nothing when someone else has made the same change", () => {
    const { result, rerender } = picks(["a"]);
    act(() => result.current.choose(new Set(["b"])));

    rerender({ now: ["b"] });

    expect(result.current.changed).toBe(false);
  });
});
