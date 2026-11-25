import { afterEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Tabs, type TabItem } from "./Tabs";

type Key = "a" | "b" | "c" | "d" | "e";
const TABS: TabItem<Key>[] = [
  { value: "a", label: "Summary" },
  { value: "b", label: "Events", count: 10 },
  { value: "c", label: "TTP reports", count: 6 },
  { value: "d", label: "Observables", count: 19 },
  { value: "e", label: "Evidence", count: 7 },
];

/** A browser that watches sizes, where every tab and More are 100 px wide and the strip 350 px. */
function narrowStrip(): void {
  class FakeObserver {
    observe = vi.fn();
    disconnect = vi.fn();
  }
  vi.stubGlobal("ResizeObserver", FakeObserver);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(100);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(350);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Tabs that keep to their strip", () => {
  it("shows the tabs that fit and the open one, and puts the rest under More", async () => {
    narrowStrip();
    render(<Tabs value="d" tabs={TABS} onChange={vi.fn()} overflow="menu" />);

    const strip = screen.getByRole("tablist");
    expect(
      within(strip)
        .getAllByRole("tab")
        .map((t) => t.textContent),
    ).toEqual(["Summary", "Observables19"]);
    expect(within(strip).getByRole("tab", { name: "Observables 19" })).toHaveAttribute("aria-selected", "true");
    await userEvent.click(screen.getByRole("button", { name: "More tabs: Events, TTP reports, Evidence" }));
    expect(screen.getByRole("button", { name: "TTP reports 6" })).toBeInTheDocument();
  });

  it("opens a tab picked from More", async () => {
    narrowStrip();
    const onChange = vi.fn();
    render(<Tabs value="a" tabs={TABS} onChange={onChange} overflow="menu" />);

    await userEvent.click(screen.getByRole("button", { name: /^More tabs/ }));
    await userEvent.click(screen.getByRole("button", { name: "Evidence 7" }));

    expect(onChange).toHaveBeenCalledWith("e");
    expect(screen.queryByRole("button", { name: "Evidence 7" })).not.toBeInTheDocument(); // the menu closed
  });

  it("moves the focus to a tab picked from More by keyboard, and leaves it for a mouse", async () => {
    narrowStrip();
    function Harness() {
      const [tab, setTab] = useState<Key>("a");
      return <Tabs value={tab} tabs={TABS} onChange={setTab} overflow="menu" />;
    }
    render(<Harness />);
    const more = () => screen.getByRole("button", { name: /^More tabs/ });

    await userEvent.click(more());
    fireEvent.click(screen.getByRole("button", { name: "Evidence 7" }), { detail: 0 }); // Enter on the item
    await waitFor(() => expect(screen.getByRole("tab", { name: "Evidence 7" })).toHaveFocus());

    await userEvent.click(more());
    fireEvent.click(screen.getByRole("button", { name: "Events 10" }), { detail: 1 }); // a mouse click
    expect(screen.getByRole("tab", { name: "Events 10" })).toHaveAttribute("aria-selected", "true");
    await new Promise((r) => requestAnimationFrame(r));
    expect(screen.getByRole("tab", { name: "Events 10" })).not.toHaveFocus();
  });

  it("shows every tab, with no More, where the browser can't watch sizes", () => {
    render(<Tabs value="a" tabs={TABS} onChange={vi.fn()} overflow="menu" />);

    expect(within(screen.getByRole("tablist")).getAllByRole("tab")).toHaveLength(TABS.length);
    expect(screen.queryByRole("button", { name: /^More tabs/ })).not.toBeInTheDocument();
  });

  it("leaves a strip without overflow as wide as its tabs", () => {
    narrowStrip();
    render(<Tabs value="a" tabs={TABS} onChange={vi.fn()} />);

    expect(screen.getAllByRole("tab")).toHaveLength(TABS.length);
    expect(screen.queryByRole("button", { name: /^More tabs/ })).not.toBeInTheDocument();
  });
});
