import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { chartStorageKeys, stampVisit, useChartSettings, useStored } from "./chartStorage";

/** Storage that refuses every read and write, as in some private windows. */
function blockStorage(): void {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new DOMException("blocked", "SecurityError");
  });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("blocked", "SecurityError");
  });
}

afterEach(() => {
  vi.useRealTimers();
});

describe("chart storage keys", () => {
  it.each([
    ["scope", chartStorageKeys.scope, "bluemeld.chart.scope.ws_a"],
    ["collapsed", chartStorageKeys.collapsed, "bluemeld.chart.collapsed.ws_a"],
    ["expanded", chartStorageKeys.expanded, "bluemeld.chart.expanded.ws_a"],
    ["visit", chartStorageKeys.visit, "bluemeld.chart.visit.ws_a"],
  ])("keeps the %s per workspace", (_name, key, expected) => {
    expect(key("ws_a")).toBe(expected);
    expect(key("ws_b")).not.toBe(expected);
  });
});

describe("stored chart state", () => {
  it("starts from the initial value when nothing is stored", () => {
    const { result } = renderHook(() => useStored("bluemeld.test", ["a"]));

    expect(result.current[0]).toEqual(["a"]);
  });

  it("starts from what was stored", () => {
    localStorage.setItem("bluemeld.test", JSON.stringify(["cmp_1", "grp:inv_2"]));

    const { result } = renderHook(() => useStored<string[]>("bluemeld.test", []));

    expect(result.current[0]).toEqual(["cmp_1", "grp:inv_2"]);
  });

  it("remembers a change", () => {
    const { result } = renderHook(() => useStored("bluemeld.test", "working"));

    act(() => result.current[1]("all"));

    expect(result.current[0]).toBe("all");
    expect(localStorage.getItem("bluemeld.test")).toBe('"all"');
  });

  it("starts from the initial value when what was stored is unreadable", () => {
    localStorage.setItem("bluemeld.test", "{not json");

    const { result } = renderHook(() => useStored("bluemeld.test", "working"));

    expect(result.current[0]).toBe("working");
  });

  it("still changes for this visit when storage is blocked", () => {
    blockStorage();
    const { result } = renderHook(() => useStored("bluemeld.test", "working"));

    act(() => result.current[1]("all"));

    expect(result.current[0]).toBe("all");
  });
});

describe("last visit", () => {
  it("is unknown on a first visit, and stamped for the next one", () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-02T08:00:00Z") });

    expect(stampVisit("ws_a")).toBeNull();
    expect(localStorage.getItem(chartStorageKeys.visit("ws_a"))).toBe("2026-10-02T08:00:00.000Z");
  });

  it("returns the previous visit and stamps this one", () => {
    localStorage.setItem(chartStorageKeys.visit("ws_a"), "2026-09-30T17:45:00.000Z");
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-02T08:00:00Z") });

    expect(stampVisit("ws_a")).toBe("2026-09-30T17:45:00.000Z");
    expect(localStorage.getItem(chartStorageKeys.visit("ws_a"))).toBe("2026-10-02T08:00:00.000Z");
  });

  it("keeps each workspace's visits apart", () => {
    localStorage.setItem(chartStorageKeys.visit("ws_a"), "2026-09-30T17:45:00.000Z");

    expect(stampVisit("ws_b")).toBeNull();
  });

  it("is unknown when storage is blocked", () => {
    blockStorage();

    expect(stampVisit("ws_a")).toBeNull();
  });
});

describe("chart settings", () => {
  it("starts with the working set and nothing collapsed or expanded", () => {
    const { result } = renderHook(() => useChartSettings("ws_a"));

    expect(result.current.scope).toBe("working");
    expect([...result.current.collapsed]).toEqual([]);
    expect([...result.current.expanded]).toEqual([]);
  });

  it("remembers the scope", () => {
    const { result } = renderHook(() => useChartSettings("ws_a"));

    act(() => result.current.setScope("all"));

    expect(result.current.scope).toBe("all");
    expect(localStorage.getItem(chartStorageKeys.scope("ws_a"))).toBe('"all"');
  });

  it("collapses a group by hand, and forgets that it was expanded", () => {
    localStorage.setItem(chartStorageKeys.expanded("ws_a"), JSON.stringify(["cmp_1"]));
    const { result } = renderHook(() => useChartSettings("ws_a"));

    act(() => result.current.setCollapsedFor("cmp_1", true));

    expect([...result.current.collapsed]).toEqual(["cmp_1"]);
    expect([...result.current.expanded]).toEqual([]);
  });

  it("expands a group by hand, so the size budget leaves it open", () => {
    localStorage.setItem(chartStorageKeys.collapsed("ws_a"), JSON.stringify(["cmp_1", "grp:inv_2"]));
    const { result } = renderHook(() => useChartSettings("ws_a"));

    act(() => result.current.setCollapsedFor("cmp_1", false));

    expect([...result.current.collapsed]).toEqual(["grp:inv_2"]);
    expect([...result.current.expanded]).toEqual(["cmp_1"]);
    expect(JSON.parse(localStorage.getItem(chartStorageKeys.expanded("ws_a")) ?? "[]")).toEqual(["cmp_1"]);
  });

  it("lists a group once however often it is collapsed", () => {
    const { result } = renderHook(() => useChartSettings("ws_a"));

    act(() => result.current.setCollapsedFor("cmp_1", true));
    act(() => result.current.setCollapsedFor("cmp_1", true));

    expect(JSON.parse(localStorage.getItem(chartStorageKeys.collapsed("ws_a")) ?? "[]")).toEqual(["cmp_1"]);
  });

  it("keeps another workspace's settings apart", () => {
    localStorage.setItem(chartStorageKeys.scope("ws_b"), '"all"');
    localStorage.setItem(chartStorageKeys.collapsed("ws_b"), JSON.stringify(["cmp_9"]));

    const { result } = renderHook(() => useChartSettings("ws_a"));

    expect(result.current.scope).toBe("working");
    expect([...result.current.collapsed]).toEqual([]);
  });
});
