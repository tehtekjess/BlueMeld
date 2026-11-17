import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useLocation } from "react-router-dom";
import { FakeEventSource } from "../test/setup";
import { mockApi, renderPage, reply } from "../test/render";
import investigator from "../test/fixtures/api/me-investigator.json";
import type { Me } from "./types";
import { initials } from "./format";
import { useLive } from "./live";
import { AppShell, type NavItem } from "./shell";

const lee = investigator as unknown as Me;
const ws = lee.workspaces[0]!.id;
const NAV: NavItem[] = [
  { to: `/w/${ws}`, label: "Board", end: true },
  { to: `/w/${ws}/attack`, label: "ATT&CK", count: 3 },
  { to: `/w/${ws}/bulletins`, label: "Bulletins", count: 0 },
];

/** The page inside the shell; it breaks on /broken, to show the shell catching a page error. */
function Page() {
  const { pathname } = useLocation();
  if (pathname.endsWith("/broken")) throw new Error("The page broke");
  return <p>Page at {pathname}</p>;
}

function renderShell(
  opts: { me?: Me; url?: string; right?: ReactNode; subtitle?: ReactNode; refresh?: () => Promise<void> } = {},
) {
  return renderPage(
    <AppShell app="investigator" nav={NAV} right={opts.right} subtitle={opts.subtitle}>
      <Page />
    </AppShell>,
    { me: opts.me ?? lee, path: "/w/:wsId/*", url: opts.url ?? `/w/${ws}`, refresh: opts.refresh },
  );
}

const themeButton = () => screen.getByTitle(/^Theme: /);

afterEach(() => {
  document.documentElement.removeAttribute("data-theme");
  FakeEventSource.instances.length = 0;
});

describe("app shell", () => {
  it("names the product and the area in the organization's words", () => {
    renderShell();

    const brand = screen.getByRole("link", { name: new RegExp(`BlueMeld.*${lee.org.labels.workspaces}`) });
    expect(brand).toHaveAttribute("href", "/app/");
  });

  it("links to each page and marks the current one", () => {
    renderShell({ url: `/w/${ws}/attack` });

    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(within(nav).getByRole("link", { name: /ATT&CK/ })).toHaveAttribute("aria-current", "page");
    expect(within(nav).getByRole("link", { name: "Board" })).not.toHaveAttribute("aria-current");
    expect(within(nav).getByRole("link", { name: "Bulletins" })).toHaveAttribute("href", `/w/${ws}/bulletins`);
  });

  it("shows a count beside a page only when there is something to count", () => {
    renderShell();

    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(within(nav).getByRole("link", { name: "ATT&CK 3" })).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Bulletins" })).toHaveTextContent(/^Bulletins$/);
  });

  it("moves to a page from the navigation", () => {
    renderShell();

    fireEvent.click(screen.getByRole("link", { name: /ATT&CK/ }));

    expect(screen.getByText(`Page at /w/${ws}/attack`)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /ATT&CK/ })).toHaveAttribute("aria-current", "page");
  });

  it("shows the caller's subtitle and controls", () => {
    renderShell({ subtitle: <span>Blue team 1</span>, right: <button>Search</button> });

    expect(screen.getByText("Blue team 1")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Search" })).toBeInTheDocument();
  });

  it("keeps the frame when a page breaks, and clears the error on moving to another page", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined); // React and the boundary report the error
    renderShell({ url: `/w/${ws}/broken` });
    expect(screen.getByTestId("error-boundary")).toHaveTextContent("The page broke");

    fireEvent.click(screen.getByRole("link", { name: "Board" }));

    expect(screen.queryByTestId("error-boundary")).not.toBeInTheDocument();
    expect(screen.getByText(`Page at /w/${ws}`)).toBeInTheDocument();
  });
});

describe("live status", () => {
  function Listening() {
    useLive([`workspace:${ws}`], () => undefined);
    return null;
  }

  it("shows live updates connected while nothing needs them", () => {
    renderShell();

    expect(screen.getByTitle("Live updates connected")).toBeInTheDocument();
  });

  it("warns while live updates reconnect, and clears the warning when they are back", async () => {
    renderPage(
      <AppShell app="investigator" nav={NAV}>
        <Listening />
      </AppShell>,
      { me: lee, path: "/w/:wsId/*", url: `/w/${ws}` },
    );
    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    const stream = FakeEventSource.instances[0]!;

    act(() => stream.onerror?.(new Event("error")));
    expect(screen.getByTitle("Live updates reconnecting; polling meanwhile")).toBeInTheDocument();
    act(() => stream.emit("hello", {}));

    expect(screen.getByTitle("Live updates connected")).toBeInTheDocument();
  });
});

describe("area switcher", () => {
  it("is not offered to someone with one area", () => {
    renderShell();

    expect(screen.queryByTitle("Switch area")).not.toBeInTheDocument();
  });

  it("lists the other areas, marking this one", () => {
    renderShell({ me: { ...lee, apps: ["investigator", "intel"] } });

    fireEvent.click(screen.getByTitle("Switch area"));

    expect(screen.getByRole("link", { name: `${lee.org.labels.workspaces} (here)` })).toHaveAttribute("href", "/app/");
    expect(screen.getByRole("link", { name: lee.org.labels.intel_cell })).toHaveAttribute("href", "/intel/");
  });
});

describe("theme button", () => {
  it.each([
    ["system", "dark", "dark"],
    ["dark", "light", "light"],
    ["light", "system", null],
  ] as const)("goes from the %s theme to the %s theme", (from, to, attribute) => {
    localStorage.setItem("bluemeld.theme", from);
    renderShell();
    expect(themeButton()).toHaveAttribute("title", `Theme: ${from}`);

    fireEvent.click(themeButton());

    expect(themeButton()).toHaveAttribute("title", `Theme: ${to}`);
    expect(localStorage.getItem("bluemeld.theme")).toBe(to);
    expect(document.documentElement.getAttribute("data-theme")).toBe(attribute);
  });
});

describe("user menu", () => {
  const openMenu = () => fireEvent.click(screen.getByRole("button", { name: initials(lee.user.name) }));

  it("shows who is signed in, their clearance and their organization", () => {
    renderShell();

    openMenu();

    expect(screen.getByText(lee.user.name)).toBeInTheDocument();
    expect(screen.getByText(lee.user.email)).toBeInTheDocument();
    expect(screen.getByText(`TLP:${lee.user.tlp_clearance}`)).toBeInTheDocument();
    expect(screen.getByText(lee.org.name)).toBeInTheDocument();
  });

  it("signs out and goes to the sign-in page", async () => {
    const location = { pathname: `/app/w/${ws}`, search: "", href: `http://localhost/app/w/${ws}` };
    vi.stubGlobal("location", location);
    const http = mockApi({ "POST /auth/logout": {} });
    renderShell();
    openMenu();

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));

    await waitFor(() => expect(location.href).toBe("/"));
    expect(http.called("POST /auth/logout")).toHaveLength(1);
  });

  it("opens the profile picture dialog in place of the menu", () => {
    renderShell();
    openMenu();

    fireEvent.click(screen.getByRole("button", { name: "Profile picture…" }));

    expect(screen.getByRole("dialog", { name: "Profile picture" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sign out" })).not.toBeInTheDocument();
  });

  it("shows the person's picture on its button once they have one", () => {
    renderShell({ me: { ...lee, pictures: { [lee.user.id]: "a1b2c3" } } });

    const button = screen.getByRole("button", { name: lee.user.name });
    expect(within(button).getByRole("img")).toHaveAttribute("src", `/v1/users/${lee.user.id}/picture?v=a1b2c3`);
  });
});

describe("user menu: Show advanced tools", () => {
  const withTools = (shown: boolean): Me => ({ ...lee, user: { ...lee.user, show_advanced_tools: shown } });
  const openMenu = () => fireEvent.click(screen.getByRole("button", { name: initials(lee.user.name) }));
  const toolsSwitch = () => screen.getByRole("switch", { name: "Show advanced tools" });

  it.each([true, false])("shows the switch as the person saved it (%s)", (shown) => {
    renderShell({ me: withTools(shown) });

    openMenu();

    expect(toolsSwitch()).toHaveAttribute("aria-checked", String(shown));
  });

  it("saves the choice for the person, then reloads them so every screen follows it", async () => {
    const http = mockApi({ "PATCH /me": {} });
    const refresh = vi.fn(() => Promise.resolve());
    renderShell({ me: withTools(false), refresh });
    openMenu();

    fireEvent.click(toolsSwitch());

    expect(toolsSwitch()).toHaveAttribute("aria-checked", "true");
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    expect(http.called("PATCH /me").map((c) => c.body)).toEqual([{ show_advanced_tools: true }]);
  });

  it("goes back to the saved choice and says why when the save fails", async () => {
    mockApi({ "PATCH /me": reply(403, { detail: "This endpoint is for people, not service accounts" }) });
    const refresh = vi.fn(() => Promise.resolve());
    renderShell({ me: withTools(true), refresh });
    openMenu();

    fireEvent.click(toolsSwitch());

    expect(await screen.findByText("This endpoint is for people, not service accounts")).toBeInTheDocument();
    expect(toolsSwitch()).toHaveAttribute("aria-checked", "true");
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe("archived incident banner", () => {
  const archived = (at: string | null): Me => ({ ...lee, org: { ...lee.org, archived_at: at } });

  it("says the incident is read-only, and since when, while it is archived", () => {
    renderShell({ me: archived("2026-10-24T09:30:00Z") });

    expect(screen.getByText(/this incident is read-only/)).toHaveTextContent(
      /^Archived .+: this incident is read-only$/,
    );
  });

  it("is not shown while the incident is live", () => {
    renderShell({ me: archived(null) });

    expect(screen.queryByText(/this incident is read-only/)).not.toBeInTheDocument();
  });
});
