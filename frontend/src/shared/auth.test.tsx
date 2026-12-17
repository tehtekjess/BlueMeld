import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import { failOnce, mockApi, reply, type ApiCall } from "../test/render";
import investigator from "../test/fixtures/api/me-investigator.json";
import intelLead from "../test/fixtures/api/me-intel-lead.json";
import type { AppKey, Me } from "./types";
import { api, ApiError, ARCHIVED_DETAIL, setCsrf } from "./api";
import { APP_NAMES, AppRoot, logout, queryClient, useIsWorkspaceLead, useLabels, useMe, useRefreshMe } from "./auth";
import { MeProvider } from "./MeProvider";
import { isInternalName, setInternalDomains } from "./observables/classify";
import { customTypes, registerCustomTypes } from "./observables/labels";

const lee = investigator as unknown as Me;
const ian = intelLead as unknown as Me;

/** Put the page at `pathname` (the browser boundary: navigation is recorded, not performed). */
function openAt(pathname: string) {
  const location = { pathname, search: "", href: `http://localhost${pathname}`, replace: vi.fn() };
  vi.stubGlobal("location", location);
  return location;
}

/** A page inside the area: who is signed in, the organization's label for its teams, a reload, and a write that
 * shows why it was refused. */
function Page() {
  const me = useMe();
  const labels = useLabels();
  const refresh = useRefreshMe();
  const [refusal, setRefusal] = useState("");
  const write = (): void => {
    void api.post("/cards", {}).then(
      () => setRefusal(""),
      (e: unknown) => setRefusal(e instanceof Error ? e.message : String(e)),
    );
  };
  return (
    <div>
      <p>Signed in as {me.user.name}</p>
      <p>Teams are called {labels.workspaces}</p>
      <p>{me.org.archived_at ? "The incident is archived" : "The incident is live"}</p>
      <p>
        Custom types:{" "}
        {customTypes()
          .map((t) => t.label)
          .join(", ") || "none"}
      </p>
      <button onClick={() => void refresh()}>Reload me</button>
      <button onClick={write}>Write</button>
      {refusal && <p>Refused: {refusal}</p>}
    </div>
  );
}

function renderArea(app: AppKey = "investigator") {
  return render(
    <AppRoot app={app}>
      <Page />
    </AppRoot>,
  );
}

afterEach(() => {
  registerCustomTypes([]);
  setInternalDomains([]);
  setCsrf(null);
  queryClient.clear();
  document.documentElement.removeAttribute("data-theme");
});

describe("AppRoot", () => {
  it("shows a spinner while the user loads", () => {
    openAt("/app/");
    mockApi({ "GET /me": () => new Promise(() => undefined) });

    renderArea();

    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("opens the area for a user who may use it", async () => {
    openAt("/app/");
    mockApi({ "GET /me": lee });

    renderArea();

    expect(await screen.findByText(`Signed in as ${lee.user.name}`)).toBeInTheDocument();
    expect(screen.getByText(`Teams are called ${lee.org.labels.workspaces}`)).toBeInTheDocument();
  });

  it("sends the session's CSRF token with writes once the user has loaded", async () => {
    openAt("/app/");
    mockApi({ "GET /me": lee, "POST /cards": {} });
    renderArea();

    fireEvent.click(await screen.findByRole("button", { name: "Write" }));

    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2));
    const headers = vi.mocked(fetch).mock.calls[1]![1]!.headers as Record<string, string>;
    expect(headers["X-CSRF-Token"]).toBe(lee.csrf_token);
  });

  it("learns the organization's custom observable types", async () => {
    openAt("/app/");
    mockApi({ "GET /me": { ...lee, observable_types: [{ key: "x_named_pipe", label: "Named pipe" }] } });

    renderArea();

    expect(await screen.findByText("Custom types: Named pipe")).toBeInTheDocument();
  });

  it("learns the organization's internal domains, so the tag menu reads a name under one as a host", async () => {
    openAt("/app/");
    mockApi({ "GET /me": { ...lee, org: { ...lee.org, internal_domains: ["halcyon.test"] } } });

    renderArea();
    await screen.findByText(`Signed in as ${lee.user.name}`);

    expect(isInternalName("fs-port-03.halcyon.test")).toBe(true);
  });

  it("applies the theme this browser chose", async () => {
    openAt("/app/");
    localStorage.setItem("bluemeld.theme", "dark");
    mockApi({ "GET /me": lee });

    renderArea();

    await screen.findByText(`Signed in as ${lee.user.name}`);
    expect(document.documentElement).toHaveAttribute("data-theme", "dark");
  });

  it("reloads the user on request", async () => {
    openAt("/app/");
    let me = lee;
    const http = mockApi({ "GET /me": () => me });
    renderArea();
    await screen.findByText(`Signed in as ${lee.user.name}`);

    me = { ...lee, user: { ...lee.user, name: "Lee Park-Okafor" } };
    fireEvent.click(screen.getByRole("button", { name: "Reload me" }));

    expect(await screen.findByText("Signed in as Lee Park-Okafor")).toBeInTheDocument();
    expect(http.called("GET /me")).toHaveLength(2);
  });

  it("loads the user again when a change is refused because the incident is archived", async () => {
    openAt("/app/");
    let me = lee;
    const http = mockApi({ "GET /me": () => me, "POST /cards": reply(409, { detail: ARCHIVED_DETAIL }) });
    renderArea();
    await screen.findByText("The incident is live");

    me = { ...lee, org: { ...lee.org, archived_at: "2026-10-24T09:30:00Z" } };
    fireEvent.click(screen.getByRole("button", { name: "Write" }));

    expect(await screen.findByText("The incident is archived")).toBeInTheDocument();
    expect(await screen.findByText(`Refused: ${ARCHIVED_DETAIL}`)).toBeInTheDocument();
    expect(http.called("GET /me")).toHaveLength(2);
  });

  it("loads the user only once for a change refused for another reason", async () => {
    openAt("/app/");
    const http = mockApi({ "GET /me": lee, "POST /cards": reply(409, { detail: "The board is closed" }) });
    renderArea();
    await screen.findByText("The incident is live");

    fireEvent.click(screen.getByRole("button", { name: "Write" }));

    expect(await screen.findByText("Refused: The board is closed")).toBeInTheDocument();
    expect(http.called("GET /me")).toHaveLength(1);
  });

  it("loads the user again when the window regains focus, as another session may have unarchived the incident", async () => {
    openAt("/app/");
    let me: Me = { ...lee, org: { ...lee.org, archived_at: "2026-10-24T09:30:00Z" } };
    mockApi({ "GET /me": () => me });
    renderArea();
    await screen.findByText("The incident is archived");

    me = lee;
    fireEvent.focus(window);

    expect(await screen.findByText("The incident is live")).toBeInTheDocument();
  });

  it("keeps the user, with no error, when looking again fails", async () => {
    openAt("/app/");
    let answer: unknown = lee;
    const http = mockApi({ "GET /me": () => answer });
    renderArea();
    await screen.findByText(`Signed in as ${lee.user.name}`);

    answer = reply(503, { detail: "The server is restarting" });
    fireEvent.focus(window);

    await waitFor(() => expect(http.called("GET /me")).toHaveLength(2));
    expect(screen.getByText(`Signed in as ${lee.user.name}`)).toBeInTheDocument();
    expect(screen.queryByText("Could not load your account")).not.toBeInTheDocument();
  });

  it("says why the user could not load", async () => {
    openAt("/app/");
    mockApi({ "GET /me": reply(500, { detail: "Database is down" }) });

    renderArea();

    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load your account");
    expect(error).toHaveTextContent("Database is down");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("says so when the network is down", async () => {
    openAt("/app/");
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new TypeError("Failed to fetch"))),
    );

    renderArea();

    expect(await screen.findByTestId("load-error")).toHaveTextContent("Failed to fetch");
  });

  it("loads the user again on Try again, and opens the area", async () => {
    openAt("/app/");
    const http = mockApi({ "GET /me": failOnce(lee) });
    renderArea();
    const error = await screen.findByTestId("load-error");

    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByText(`Signed in as ${lee.user.name}`)).toBeInTheDocument();
    expect(http.called("GET /me")).toHaveLength(2);
    expect(screen.queryByTestId("load-error")).not.toBeInTheDocument();
  });

  it("shows the load error again when Try again fails too", async () => {
    openAt("/app/");
    const http = mockApi({ "GET /me": reply(503, { detail: "Still down" }) });
    renderArea();

    fireEvent.click(within(await screen.findByTestId("load-error")).getByRole("button", { name: "Try again" }));

    await waitFor(() => expect(http.called("GET /me")).toHaveLength(2));
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Still down");
  });

  it("goes to sign in, without an error, when nobody is signed in", async () => {
    const location = openAt("/app/");
    const http = mockApi({ "GET /me": reply(401, { detail: "Not signed in" }) });

    renderArea();

    await waitFor(() => expect(http.called("GET /me")).toHaveLength(1));
    await waitFor(() => expect(location.href).toBe(`/?next=${encodeURIComponent("/app/")}`));
    expect(screen.queryByText(/Could not load/)).not.toBeInTheDocument();
    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("sends a user to their own area when they may not use this one", async () => {
    const location = openAt("/app/");
    mockApi({ "GET /me": ian });

    renderArea("investigator");

    expect(await screen.findByText("You do not have access to this area.")).toBeInTheDocument();
    expect(location.replace).toHaveBeenCalledWith("/intel/");
    expect(screen.queryByText(/Signed in as/)).not.toBeInTheDocument();
  });

  it("stays put for a user with no area at all", async () => {
    const location = openAt("/app/");
    mockApi({ "GET /me": { ...lee, apps: [] } });

    renderArea();

    expect(await screen.findByText("You do not have access to this area.")).toBeInTheDocument();
    expect(location.replace).not.toHaveBeenCalled();
  });
});

describe("hooks outside an area", () => {
  it.each([
    ["useMe", useMe],
    ["useRefreshMe", useRefreshMe],
  ])("%s says it needs MeProvider", (name, hook) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined); // React reports the render error

    expect(() => renderHook(() => hook())).toThrow(`${name} outside MeProvider`);
  });
});

describe("leading a workspace", () => {
  const ws = lee.workspaces[0]!;
  /** Whether `who` leads workspace `wsId`, as the hook says. */
  const leads = (who: Me, wsId: string) =>
    renderHook(() => useIsWorkspaceLead(wsId), {
      wrapper: ({ children }) => (
        <MeProvider me={who} client={new QueryClient()}>
          {children}
        </MeProvider>
      ),
    }).result.current;

  it("is true for a workspace the user leads", () => {
    expect(leads(lee, ws.id)).toBe(true);
  });

  it("is false for a workspace the user investigates in", () => {
    const investigatorOnly = { ...lee, workspaces: [{ ...ws, roles: ["investigator"] }] };

    expect(leads(investigatorOnly, ws.id)).toBe(false);
  });

  it("is false for a workspace the user is not in", () => {
    expect(leads(lee, "ws_elsewhere")).toBe(false);
  });
});

describe("the shared data cache", () => {
  const retry = queryClient.getDefaultOptions().queries!.retry as (failures: number, error: unknown) => boolean;

  it.each([
    ["a server error after one failure", true, 0, new ApiError(500, "boom")],
    ["a server error after two failures", true, 1, new ApiError(503, "busy")],
    ["a server error after three failures", false, 2, new ApiError(500, "boom")],
    ["a network error", true, 0, new TypeError("Failed to fetch")],
    ["a bad request", false, 0, new ApiError(400, "bad")],
    ["a missing thing", false, 0, new ApiError(404, "Not found")],
    ["a conflict", false, 0, new ApiError(409, "closed")],
    ["the last client error status", false, 0, new ApiError(499, "x")],
    ["an error whose status is not a number", true, 0, { status: "500" }],
  ])("%s is retried: %s", (_case, retried, failures, error) => {
    expect(retry(failures, error)).toBe(retried);
  });
});

describe("area names", () => {
  it.each([
    ["investigator", "Teams"],
    ["intel", "Analysis cell"],
    ["management", "Leadership"],
    ["gold", "Platform team"],
    ["admin", "Admin"],
  ] as const)("names the %s area with the organization's label", (app, name) => {
    const labels = {
      workspaces: "Teams",
      intel_cell: "Analysis cell",
      management: "Leadership",
      gold: "Platform team",
    };

    expect(APP_NAMES[app](labels)).toBe(name);
  });

  it.each([
    ["investigator", "Workspaces"],
    ["intel", "Intel cell"],
    ["management", "Management"],
    ["gold", "Gold team"],
  ] as const)("names the %s area by default when the organization has no label", (app, name) => {
    expect(APP_NAMES[app]({})).toBe(name);
  });
});

describe("logout", () => {
  it("signs out and goes to the sign-in page", async () => {
    const location = openAt("/app/");
    const http = mockApi({ "POST /auth/logout": (call: ApiCall) => call.body });

    await logout();

    expect(http.called("POST /auth/logout")).toHaveLength(1);
    expect(location.href).toBe("/");
  });

  it("keeps to the sign-in page when a request is refused meanwhile (regression: it took the page along)", async () => {
    const location = openAt("/app/w/ws_1");
    mockApi({ "POST /auth/logout": {}, "GET /me": reply(401, { detail: "Not signed in" }) });

    await logout();
    await expect(api.get("/me")).rejects.toThrow("Not signed in");

    expect(location.href).toBe("/");
  });

  it("sends a refused request to sign in again on a page the browser's Back button brought back", async () => {
    const location = openAt("/app/w/ws_1");
    mockApi({ "POST /auth/logout": {}, "GET /me": reply(401, { detail: "Not signed in" }) });
    await logout();

    window.dispatchEvent(new Event("pageshow"));
    await expect(api.get("/me")).rejects.toThrow("Not signed in");

    expect(location.href).toBe(`/?next=${encodeURIComponent("/app/w/ws_1")}`);
  });

  it("goes to the sign-in page even when the server does not answer", async () => {
    const location = openAt("/app/");
    mockApi({ "POST /auth/logout": reply(502, { detail: "Bad gateway" }) });

    await expect(logout()).rejects.toThrow("Bad gateway");

    expect(location.href).toBe("/");
  });
});
