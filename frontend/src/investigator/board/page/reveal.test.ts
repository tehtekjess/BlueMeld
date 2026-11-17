import { afterEach, describe, expect, it, vi } from "vitest";
import { REVEAL_HIGHLIGHT_MS, REVEALED_CLASS, reveal } from "./reveal";

function targets() {
  return { focusCard: vi.fn(), openTtp: vi.fn(), setTab: vi.fn() };
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.useRealTimers();
});

describe("reveal: showing what a coach answer opens", () => {
  it("shows a card in the stream", () => {
    vi.useFakeTimers();
    const t = targets();

    reveal(t, { kind: "card", id: "crd_1" });

    expect(t.focusCard).toHaveBeenCalledWith("crd_1");
  });

  it("highlights a card already in view once the board has drawn it selected (regression: the redraw dropped the highlight)", () => {
    vi.useFakeTimers();
    const t = targets();
    const row = document.createElement("div");
    row.setAttribute("data-card-id", "crd_1");
    const scrolled = vi.fn();
    row.scrollIntoView = scrolled;
    document.body.appendChild(row);

    reveal(t, { kind: "card", id: "crd_1" });
    row.className = "card selected"; // React's commit after the click sets the card's classes
    vi.advanceTimersByTime(0);

    expect(row).toHaveClass("selected", REVEALED_CLASS);
    expect(scrolled).toHaveBeenCalled();
  });

  it("opens a TTP report in its drawer", () => {
    const t = targets();

    reveal(t, { kind: "ttp", id: "ttp_7" });

    expect(t.openTtp).toHaveBeenCalledWith("ttp_7");
  });

  it.each([
    ["event", "events", "data-event-id"],
    ["evidence", "evidence", "data-evidence-id"],
    ["observable", "observables", "data-observable-id"],
  ] as const)(
    "shows %s in its tab, scrolls to its row once drawn, and highlights it for a moment",
    (kind, tab, attr) => {
      vi.useFakeTimers();
      const t = targets();
      const row = document.createElement("li");
      row.setAttribute(attr, "x_1");
      const scrolled = vi.fn();
      row.scrollIntoView = scrolled;

      reveal(t, { kind, id: "x_1" });
      document.body.appendChild(row); // the tab draws the row a moment later
      vi.advanceTimersByTime(100);

      expect(t.setTab).toHaveBeenCalledWith(tab);
      expect(scrolled).toHaveBeenCalled();
      expect(row).toHaveClass(REVEALED_CLASS);
      vi.advanceTimersByTime(REVEAL_HIGHLIGHT_MS);
      expect(row).not.toHaveClass(REVEALED_CLASS);
    },
  );

  it("gives up quietly when the row never shows", () => {
    vi.useFakeTimers();
    const t = targets();

    reveal(t, { kind: "event", id: "gone" });
    vi.advanceTimersByTime(5000);

    expect(t.setTab).toHaveBeenCalledWith("events");
    expect(vi.getTimerCount()).toBe(0);
  });
});
