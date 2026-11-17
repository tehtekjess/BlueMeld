import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { chooseCollapse, NO_CHOICES, readStored, useCollapseChoices, type ChoiceStore } from "./collapseChoices";

/** A view's store holding each workspace's choices in memory, as `stored` gives them. */
function storeOf(stored: Record<string, { collapsed: string[]; expanded: string[] }>): ChoiceStore {
  return { load: (ws) => stored[ws] ?? NO_CHOICES, save: vi.fn() };
}

describe("collapse choices", () => {
  it("forget a choice the viewer reverses", () => {
    const collapsed = chooseCollapse(NO_CHOICES, ["a", "b"], true);
    const reversed = chooseCollapse(collapsed, ["a"], false);

    expect([collapsed, reversed]).toEqual([
      { collapsed: ["a", "b"], expanded: [] },
      { collapsed: ["b"], expanded: ["a"] },
    ]);
  });

  it("start from what the view stored for the workspace", () => {
    const store = storeOf({ ws_a: { collapsed: ["a"], expanded: ["b"] } });

    const { result } = renderHook(() => useCollapseChoices("ws_a", store));

    expect(result.current.choices).toEqual({ collapsed: ["a"], expanded: ["b"] });
  });

  it("are stored in the view's store as the viewer makes them", () => {
    const store = storeOf({});
    const { result } = renderHook(() => useCollapseChoices("ws_a", store));

    act(() => result.current.choose(["a"], true));

    expect(result.current.choices).toEqual({ collapsed: ["a"], expanded: [] });
    expect(store.save).toHaveBeenCalledWith("ws_a", { collapsed: ["a"], expanded: [] });
  });

  it("are another workspace's own once the workspace changes", () => {
    const store = storeOf({ ws_a: { collapsed: ["a"], expanded: [] }, ws_b: { collapsed: [], expanded: ["b"] } });
    const { result, rerender } = renderHook(({ ws }) => useCollapseChoices(ws, store), {
      initialProps: { ws: "ws_a" },
    });

    rerender({ ws: "ws_b" });

    expect(result.current.choices).toEqual({ collapsed: [], expanded: ["b"] });
  });

  it("read as nothing stored when what is stored is unreadable", () => {
    localStorage.setItem("bluemeld.test", "{not json");

    expect(readStored("bluemeld.test")).toBeNull();
  });
});
