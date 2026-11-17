import { describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { useReplayNotice } from "./useReplayNotice";

describe("replay notice", () => {
  it("tells the space whether a replay is open, each time it changes", () => {
    const onReplayChange = vi.fn();
    const { rerender } = renderHook(({ open }) => useReplayNotice(open, onReplayChange), {
      initialProps: { open: false },
    });

    rerender({ open: true });
    rerender({ open: false });

    expect(onReplayChange.mock.calls).toEqual([[false], [true], [false]]);
  });

  it("says the replay closed when the view goes away with it open", () => {
    const onReplayChange = vi.fn();
    const { rerender, unmount } = renderHook(({ open }) => useReplayNotice(open, onReplayChange), {
      initialProps: { open: false },
    });
    rerender({ open: true });

    unmount();

    expect(onReplayChange).toHaveBeenLastCalledWith(false);
  });

  it("tells the latest listener", () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = renderHook(({ open, cb }) => useReplayNotice(open, cb), {
      initialProps: { open: false, cb: first },
    });

    rerender({ open: true, cb: second });

    expect(second).toHaveBeenCalledWith(true);
    expect(first).not.toHaveBeenCalledWith(true);
  });

  it("works without a listener", () => {
    const { rerender, unmount } = renderHook(({ open }) => useReplayNotice(open, undefined), {
      initialProps: { open: false },
    });

    expect(() => {
      rerender({ open: true });
      unmount();
    }).not.toThrow();
  });
});
