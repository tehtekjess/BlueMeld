import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import type { NavItem } from "./shell";
import { TopNav } from "./TopNav";

const NAV: NavItem[] = [
  { to: "/w/1/plan", label: "Plan" },
  { to: "/w/1", label: "Investigations", end: true },
  { to: "/w/1/environment", label: "Environment" },
  { to: "/w/1/bulletins", label: "Advisories", count: 2 },
  { to: "/w/1/attack", label: "ATT&CK" },
];

/** A browser that watches sizes, where each link and More are 100 px wide and the bar 350 px. */
function narrowBar(): void {
  class FakeObserver {
    observe = vi.fn();
    disconnect = vi.fn();
  }
  vi.stubGlobal("ResizeObserver", FakeObserver);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(100);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(350);
}

function openAt(url: string) {
  render(
    <MemoryRouter initialEntries={[url]}>
      <TopNav nav={NAV} />
    </MemoryRouter>,
  );
  return screen.getByRole("navigation", { name: "Main" });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("The top navigation", () => {
  it("shows the links that fit and puts the rest under More, with their counts", async () => {
    narrowBar();
    const nav = openAt("/w/1/plan");

    expect(
      within(nav)
        .getAllByRole("link")
        .map((a) => a.textContent),
    ).toEqual(["Plan", "Investigations"]);
    const more = within(nav).getByRole("button", { name: "More: Environment, Advisories, ATT&CK" });
    expect(more).toHaveTextContent("2"); // the unseen advisories
    await userEvent.click(more);
    expect(screen.getByRole("link", { name: "Advisories 2" })).toHaveAttribute("href", "/w/1/bulletins");
  });

  it("leaves room for the count More carries (regression: More with a count pushed the bar wider than its room)", () => {
    narrowBar();
    // a count widens what holds it by 25 px: two links fit beside a bare More, but not beside More with its count
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.querySelector(".count") ? 125 : 100;
    });
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(310);
    const nav = openAt("/w/1/plan");

    expect(
      within(nav)
        .getAllByRole("link")
        .map((a) => a.textContent),
    ).toEqual(["Plan"]);
    expect(within(nav).getByRole("button", { name: /^More: / })).toHaveTextContent("2");
  });

  it("keeps the open page's link on the bar", () => {
    narrowBar();
    const nav = openAt("/w/1/attack");

    expect(
      within(nav)
        .getAllByRole("link")
        .map((a) => a.textContent),
    ).toEqual(["Plan", "ATT&CK"]);
    expect(within(nav).getByRole("link", { name: "ATT&CK" })).toHaveClass("active");
  });

  it("shows every link where the browser can't watch sizes", () => {
    const nav = openAt("/w/1");

    expect(within(nav).getAllByRole("link")).toHaveLength(NAV.length);
    expect(within(nav).queryByRole("button", { name: /^More/ })).not.toBeInTheDocument();
  });
});
