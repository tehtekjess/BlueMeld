import { afterEach, describe, expect, it } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import { FakeEventSource } from "../test/setup";
import { makeMe, mockApi, nth, renderPage } from "../test/render";
import { ManagementApp } from "./ManagementApp";
import dashboard from "../test/fixtures/api/management-dashboard.json";
import bulletinsSample from "../test/fixtures/api/management-bulletins.json";
import investigationSample from "../test/fixtures/api/management-investigation.json";
import teamsSample from "../test/fixtures/api/teams.json";
import mgmtPlanSample from "../test/fixtures/api/management-workspace-plan.json";
import mgmtRequirements from "../test/fixtures/api/management-workspace-plan-requirements.json";
import { RECORDED } from "../test/investigationPlan";
import { deciderPlanList, plansWaiting } from "../test/planList";
import userEvent from "@testing-library/user-event";
import type { Bulletin, ManagementInvestigation, PlanTop, Team } from "@shared/types";

const me = makeMe({ org_roles: ["management"], apps: ["management"], workspaces: [], roles: [] });
const bulletins = bulletinsSample as unknown as Bulletin[];
const managementInvestigation = investigationSample as unknown as ManagementInvestigation;
const unacked = bulletins.filter((b) => !b.acknowledged);
const teams = teamsSample as Team[];
const mgmtPlan = mgmtPlanSample as unknown as PlanTop;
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
    ).toEqual(["Dashboard", "Plans", "Reports", "Requirements", "Actors", "COP", me.org.labels.bulletins, "Actions"]);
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
      "Plans",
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

describe("Management portal: a team's plan", () => {
  it("counts on Plans the teams whose working theory has a change waiting", async () => {
    const waiting = plansWaiting();
    renderManagement("/", { "GET /plans/waiting": waiting });
    await waitFor(() => expect(link(/^Plans/)).toHaveTextContent(new RegExp(`^Plans${waiting.theory.length}$`)));
  });

  it("counts a team once on Plans, whatever waits on its plan, and however much", async () => {
    renderManagement("/", {
      "GET /plans/waiting": { theory: ["ws_a", "ws_b"], hypotheses: ["ws_b", "ws_c"], questions: ["ws_b", "ws_d"] },
    });
    await waitFor(() => expect(link(/^Plans/)).toHaveTextContent(/^Plans4$/));
  });

  it.each([
    { what: "a hypothesis", waiting: { theory: [], hypotheses: ["ws_a"], questions: [] } },
    { what: "a question", waiting: { theory: [], hypotheses: [], questions: ["ws_a"] } },
  ])("counts a team on Plans when only $what waits", async ({ waiting }) => {
    renderManagement("/", { "GET /plans/waiting": waiting });
    await waitFor(() => expect(link(/^Plans/)).toHaveTextContent(/^Plans1$/));
  });

  it("shows no count on Plans once nothing waits", async () => {
    let waiting = { theory: ["ws_a"], hypotheses: [] as string[], questions: ["ws_a"] };
    const api = renderManagement("/", { "GET /plans/waiting": () => waiting });
    await waitFor(() => expect(link(/^Plans/)).toHaveTextContent(/^Plans1$/));
    waiting = { theory: [], hypotheses: [], questions: [] };
    await waitFor(() => expect(FakeEventSource.instances.at(-1)?.url).toContain("mgmt"));
    act(() => FakeEventSource.instances.at(-1)!.emit("message", { topic: "mgmt", type: "plan" }));
    await waitFor(() => expect(api.called("GET /plans/waiting")).toHaveLength(2));
    await waitFor(() => expect(link(/^Plans/)).toHaveTextContent(/^Plans$/));
  });

  it("opens Plans on the first team's plan, and reloads it when the plan or the requirements change", async () => {
    const team = nth(teams, 0);
    const api = renderManagement("/plan", {
      "GET /teams": teams,
      "GET /workspaces/:ws/plan": mgmtPlan,
      "GET /workspaces/:ws/plan/requirements": mgmtRequirements,
      "GET /workspaces/:ws/plan/list": deciderPlanList(),
    });
    await screen.findByText(mgmtPlan.theory!.text, { selector: ".plan-theory-text" });
    expect(link(/^Plans/)).toHaveAttribute("aria-current", "page");
    await waitFor(() => expect(FakeEventSource.instances.at(-1)?.url).toContain("mgmt"));
    const plan = `GET /workspaces/${team.id}/plan`;
    const requirements = `GET /workspaces/${team.id}/plan/requirements`;
    await waitFor(() => expect(api.called(requirements)).toHaveLength(1));
    const before = api.called(plan).length;

    act(() =>
      FakeEventSource.instances.at(-1)!.emit("message", { topic: "mgmt", type: "plan", workspace_id: team.id }),
    );
    await waitFor(() => expect(api.called(plan).length).toBeGreaterThan(before));
    await waitFor(() => expect(api.called(`${plan}/list`).length).toBeGreaterThan(1)); // and its hypotheses
    act(() => FakeEventSource.instances.at(-1)!.emit("message", { topic: "mgmt", type: "requirements" }));
    await waitFor(() => expect(api.called(requirements).length).toBeGreaterThan(1));
  });

  it("opens the investigation plan of a question on a team's plan, and reloads it when the plan changes", async () => {
    const team = nth(teams, 0);
    const { question } = RECORDED.management;
    const api = renderManagement(`/plan/${team.id}/${question.id}`, {
      "GET /teams": teams,
      "GET /workspaces/:ws/plan/questions/:pq/rows": RECORDED.management,
      "GET /workspaces/:ws/plan/requirements": mgmtRequirements,
    });

    expect(await screen.findByRole("heading", { level: 1, name: question.text })).toBeInTheDocument();
    expect(link(/^Plans/)).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: `Plan · ${team.name}` })).toHaveAttribute(
      "href",
      `/plan/${team.id}#${question.id}`,
    );
    const rows = `GET /workspaces/${team.id}/plan/questions/${question.id}/rows`;
    await waitFor(() => expect(FakeEventSource.instances.at(-1)?.url).toContain("mgmt"));
    const before = api.called(rows).length;
    act(() =>
      FakeEventSource.instances.at(-1)!.emit("message", { topic: "mgmt", type: "plan", workspace_id: team.id }),
    );
    await waitFor(() => expect(api.called(rows).length).toBeGreaterThan(before));
  });

  it("says when the team of a question's investigation plan isn't in the incident", async () => {
    renderManagement("/plan/ws_gone/pqn_1", { "GET /teams": teams });

    expect(await screen.findByText("Plan not found")).toBeInTheDocument();
  });
});
