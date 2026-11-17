import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useExclusiveSubmit, useSubmit, type SubmitOptions } from "./useSubmit";

/** An action that waits until the test lets it finish (or fail). */
function heldAction() {
  let finish: () => void = () => undefined;
  let fail: (e: unknown) => void = () => undefined;
  const action = vi.fn<(what?: string) => Promise<void>>(
    () =>
      new Promise<void>((resolve, reject) => {
        finish = resolve;
        fail = reject;
      }),
  );
  return { action, finish: () => finish(), fail: (e: unknown) => fail(e) };
}

function setup(o: SubmitOptions = {}) {
  const held = heldAction();
  const hook = renderHook((opts: SubmitOptions) => useSubmit(held.action, opts), { initialProps: o });
  return { ...held, hook };
}

describe("useSubmit", () => {
  it("runs the action with its arguments and shows busy until it ends", async () => {
    const { action, finish, hook } = setup();

    let run!: Promise<void>;
    act(() => {
      run = hook.result.current.submit("first");
    });
    expect(action).toHaveBeenCalledWith("first");
    expect(hook.result.current.busy).toBe(true);
    await act(async () => {
      finish();
      await run;
    });

    expect(hook.result.current.busy).toBe(false);
  });

  it("ignores a second submit while the first is in flight, even before a re-render", async () => {
    const { action, finish, hook } = setup();
    const { submit } = hook.result.current;

    let first!: Promise<void>;
    await act(async () => {
      first = submit();
      await submit();
      finish();
      await first;
    });

    expect(action).toHaveBeenCalledTimes(1);
  });

  it("submits again once the first has finished", async () => {
    const { action, finish, hook } = setup();
    let first!: Promise<void>;
    act(() => {
      first = hook.result.current.submit();
    });
    await act(async () => {
      finish();
      await first;
    });

    act(() => void hook.result.current.submit());

    expect(action).toHaveBeenCalledTimes(2);
  });

  it("does nothing while the form isn't ready", async () => {
    const { action, hook } = setup({ ready: false });

    await act(() => hook.result.current.submit());

    expect(action).not.toHaveBeenCalled();
    expect(hook.result.current.busy).toBe(false);
  });

  it("names which of a group is running, and starts no other until it ends", async () => {
    const { action, finish } = heldAction();
    const other = vi.fn(() => Promise.resolve());
    const hook = renderHook(() => useExclusiveSubmit<"check" | "submit">());

    let first!: Promise<void>;
    act(() => {
      first = hook.result.current.run("check", action);
    });
    expect(hook.result.current.running).toBe("check");
    await act(() => hook.result.current.run("submit", other));
    expect(other).not.toHaveBeenCalled();
    await act(async () => {
      finish();
      await first;
    });

    expect(hook.result.current.running).toBeNull();
    await act(() => hook.result.current.run("submit", other));
    expect(other).toHaveBeenCalledTimes(1);
  });

  it("shows a failure, then lets the user try again", async () => {
    const onError = vi.fn();
    const { action, fail, hook } = setup({ onError });
    let first!: Promise<void>;
    act(() => {
      first = hook.result.current.submit();
    });
    const error = new Error("The board is closed");

    await act(async () => {
      fail(error);
      await first;
    });

    expect(onError).toHaveBeenCalledWith(error);
    expect(hook.result.current.busy).toBe(false);
    act(() => void hook.result.current.submit());
    expect(action).toHaveBeenCalledTimes(2);
  });
});
