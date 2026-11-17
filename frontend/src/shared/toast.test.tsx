import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { ApiError } from "./api";
import { toast, toastError, ToastHost } from "./toast";

/** The toasts on screen, oldest first. */
const shown = () => [...screen.getByRole("status").children].map((t) => t.textContent);

beforeEach(() => {
  vi.useFakeTimers();
  render(<ToastHost />);
});

afterEach(() => {
  // every toast expires, so the next test starts with none
  act(() => {
    vi.runOnlyPendingTimers();
  });
  vi.useRealTimers();
});

describe("toasts", () => {
  it("shows a message in a polite live region", () => {
    act(() => toast("Saved"));

    expect(screen.getByRole("status")).toHaveAttribute("aria-live", "polite");
    expect(screen.getByText("Saved")).not.toHaveClass("error");
  });

  it("keeps a message for three seconds", () => {
    act(() => toast("Saved"));

    act(() => {
      vi.advanceTimersByTime(2999);
    });

    expect(shown()).toEqual(["Saved"]);
  });

  it("removes a message after three seconds", () => {
    act(() => toast("Saved"));

    act(() => {
      vi.advanceTimersByTime(3000);
    });

    expect(shown()).toEqual([]);
  });

  it("keeps an error for six seconds, so there is time to read it", () => {
    act(() => toast("Could not save", { error: true }));

    act(() => {
      vi.advanceTimersByTime(5999);
    });
    expect(screen.getByText("Could not save")).toHaveClass("error");
    act(() => {
      vi.advanceTimersByTime(1);
    });

    expect(shown()).toEqual([]);
  });

  it("keeps a message for as long as asked", () => {
    act(() => toast("Copied", { ms: 500 }));

    act(() => {
      vi.advanceTimersByTime(500);
    });

    expect(shown()).toEqual([]);
  });

  it("shows at most four, pushing out the oldest", () => {
    act(() => ["one", "two", "three", "four", "five"].forEach((t) => toast(t)));

    expect(shown()).toEqual(["two", "three", "four", "five"]);
  });

  it("removes each message on its own schedule", () => {
    act(() => toast("first"));
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    act(() => toast("second"));

    act(() => {
      vi.advanceTimersByTime(2000);
    });

    expect(shown()).toEqual(["second"]);
  });

  it("shows a failed request in the API's words, as an error", () => {
    act(() => toastError(new ApiError(409, "The board is closed")));

    expect(screen.getByText("The board is closed")).toHaveClass("error");
  });

  it("shows every host the same messages, and stops updating an unmounted one", () => {
    const second = render(<ToastHost />);
    act(() => toast("Saved"));
    expect(screen.getAllByText("Saved")).toHaveLength(2);

    second.unmount();
    act(() => toast("Again"));

    expect(screen.getAllByText("Again")).toHaveLength(1);
  });
});
