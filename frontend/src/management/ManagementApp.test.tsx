import { afterEach, describe, expect, it } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import { FakeEventSource } from "../test/setup";
import { makeMe, mockApi, nth, renderPage } from "../test/render";
import { ManagementApp } from "./ManagementApp";
import dashboard from "../test/fixtures/api/management-dashboard.json";
import bulletinsSample from "../test/fixtures/api/management-bulletins.json";
import investigationSample from "../test/fixtures/api/management-investigation.json";
import userEvent from "@testing-library/user-event";
import type { Bulletin, ManagementInvestigation } from "@shared/types";

const me = makeMe({ org_roles: ["management"], apps: ["management"], workspaces: [], roles: [] });
const bulletins = bulletinsSample as unknown as Bulletin[];
const managementInvestigation = investigationSample as unknown as ManagementInvestigation;
const unacked = bulletins.filter((b) => !b.acknowledged);
/** A dashboard with nothing to decide: no report awaiting a decision, no request awaiting approval. */
const quiet = { ...dashboard, awaiting_decision: [], action_requests_awaiting: 0 };

function renderManagement(url = "/", routes: Record<string, unknown> = {}) {
  const api = mockApi({ "GET /management/dashboard": dashboard, "GET /management/bulletins": bulletins, ...routes });
  renderPage(<ManagementApp />, { me, path: "/*", url });
  return api;
}

const nav = () => screen.getByRole("navigation", { name: "Main" });
const link = (name: RegExp) => within(nav()).getByRole("link", { name });

afterEach(() => {
  FakeEventSource.instances.length = 0;
});

describe("Management portal: navigation", () => {
  it("lists the pages in order, in the organization's words", () => {
    renderManagement();

    expect(
      within(nav())
        .getAllByRole("link")
        .map((a) => a.textContent.replace(/\d+$/, "")),
    ).toEqual(["Dashboard", "Reports", "Requirements", "Actors", "COP", me.org.labels.bulletins, "Actions"]);
  });

  it("adds every team's boards after Reports when Management reads them live", () => {
    mockApi({ "GET /management/dashboard": dashboard, "GET /management/bulletins": bulletins });
    renderPage(<ManagementApp />, { me: { ...me, org: { ...me.org, management_view: "live" } }, path: "/*", url: "/" });

    expect(
      within(nav())
        .getAllByRole("link")
        .map((a) => a.textContent.replace(/\d+$/, "")),
    ).toEqual([
      "Dashboard",
      "Reports",
      "Investigations",
      "Requirements",
      "Actors",
      "COP",
      me.org.labels.bulletins,
      "Actions",
    ]);
    expect(link(/^Investigations/)).toHaveAttribute("href", "/boards");
  });

  it("goes from the boards to one, live, and back to the boards as they were filtered", async () => {
    const live = { ...me, org: { ...me.org, management_view: "live" as const } };
    const board = { ...managementInvestigation.investigation, workspace_name: "Blue team 1" };
    mockApi({
      "GET /management/dashboard": dashboard,
      "GET /management/bulletins": bulletins,
      "GET /management/investigations": [board],
      "GET /management/investigations/:id": managementInvestigation,
      "GET /teams": [],
    });
    renderPage(<ManagementApp />, { me: live, path: "/*", url: "/boards?state=all" });

    await userEvent.click(await screen.findByRole("link", { name: (n) => n.includes(board.title) }));

    expect(await screen.findByRole("heading", { name: board.title })).toBeInTheDocument();
    const back = screen.getAllByRole("link", { name: /Investigations/ }).find((a) => a.classList.contains("mg-back"))!;
    expect(back).toHaveAttribute("href", "/boards?state=all");
  });

  it("opens the boards from the open-boards tile when Management reads them live", async () => {
    mockApi({
      "GET /management/dashboard": dashboard,
      "GET /management/bulletins": bulletins,
      "GET /management/versions": [],
    });
    renderPage(<ManagementApp />, { me: { ...me, org: { ...me.org, management_view: "live" } }, path: "/*", url: "/" });

    const tile = await screen.findByText(/^Open investigations/);
    expect(tile.closest("a")).toHaveAttribute("href", "/boards");
  });

  it("counts the reports awaiting a decision, the unacknowledged bulletins and the requests awaiting approval", async () => {
    renderManagement();

    await waitFor(() =>
      expect(link(/^Reports/)).toHaveTextContent(new RegExp(`^Reports${dashboard.awaiting_decision.length}$`)),
    );
    expect(link(/^Actions/)).toHaveTextContent(new RegExp(`^Actions${dashboard.action_requests_awaiting}$`));
    await waitFor(() =>
      expect(link(new RegExp(`^${me.org.labels.bulletins}`))).toHaveTextContent(
        new RegExp(`^${me.org.labels.bulletins}${unacked.length}$`),
      ),
    );
  });

  it("shows no Reports or Actions badge when nothing awaits a decision or approval", async () => {
    renderManagement("/", { "GET /management/dashboard": quiet });
    await screen.findByRole("link", { name: /Awaiting your decision/ }); // the dashboard has loaded

    expect(link(/^Reports/)).toHaveTextContent(/^Reports$/);
    expect(link(/^Actions/)).toHaveTextContent(/^Actions$/);
  });

  it("shows no bulletins badge once every bulletin is acknowledged", async () => {
    renderManagement("/bulletins", {
      "GET /management/bulletins": bulletins.map((b) => ({ ...b, acknowledged: true })),
    });
    await screen.findByText(nth(bulletins, 0).title); // the bulletins have loaded

    expect(link(new RegExp(`^${me.org.labels.bulletins}`))).toHaveTextContent(
      new RegExp(`^${me.org.labels.bulletins}$`),
    );
  });

  it("sends an unknown path to the Dashboard", async () => {
    renderManagement("/nowhere");

    await waitFor(() => expect(link(/^Dashboard/)).toHaveAttribute("aria-current", "page"));
  });
});

describe("Management portal: live updates", () => {
  it("refetches the Management queries on an mgmt message", async () => {
    const api = renderManagement();
    await waitFor(() => expect(api.called("GET /management/dashboard")).not.toHaveLength(0));
    await waitFor(() => expect(FakeEventSource.instances.at(-1)?.url).toContain("mgmt"));
    const before = api.called("GET /management/bulletins").length;

    act(() => FakeEventSource.instances.at(-1)!.emit("message", { topic: "mgmt", type: "bulletin" }));

    await waitFor(() => expect(api.called("GET /management/bulletins").length).toBeGreaterThan(before));
  });
});
