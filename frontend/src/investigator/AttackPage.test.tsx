import { describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useLocation } from "react-router-dom";
import { failOnce, mockApi, nth, renderPage, reply, type ApiCall } from "../test/render";
import techniques from "../test/fixtures/api/techniques.json";
import tacticFixture from "../test/fixtures/api/tactics.json";
import chart from "../test/fixtures/api/workspace-chart.json";
import actors from "../test/fixtures/api/threat-actors.json";
import { AttackPage } from "./AttackPage";
import { TechniquePage } from "./TechniquePage";

const tactics = [{ id: "TA0001", shortname: "initial-access", name: "Initial Access", description: "" }];
// a technique whose only report is on one of its sub-techniques (e.g. T1566 through T1566.001)
const parent = techniques.find(
  (t) => !t.is_subtechnique && t.tactics.includes("initial-access") && t.sub_count && !t.own_count,
)!;

describe("ATT&CK", () => {
  it("counts a sub-technique's report on its parent's row, and says so (regression: exact IDs only)", async () => {
    mockApi({
      "GET /tactics": tactics,
      "GET /techniques": techniques,
      "GET /workspaces/:ws/chart": chart,
      "GET /threat-actors": actors,
    });
    renderPage(<AttackPage />, { path: "/w/:wsId/attack", url: "/w/ws_1/attack" });
    const badge = await screen.findByLabelText(
      `${parent.sub_count} TTP report${parent.sub_count === 1 ? "" : "s"} on its sub-techniques`,
    );
    expect(badge.closest("a")).toHaveAttribute("href", `/w/ws_1/attack/${parent.attack_id}`);
    expect(badge).toHaveTextContent(`(${parent.sub_count} sub)`);
  });

  it("asks for the technique's reports without withdrawn ones, as the matrix counts them", async () => {
    const api = mockApi({
      "GET /techniques/:id": {
        ...parent,
        description: "",
        detection: "",
        url: null,
        subtechniques: [],
        own_investigations: [],
      },
      "GET /ttp-templates/resolve": reply(404, { detail: "No template" }),
      "GET /workspaces/:ws/ttp-reports": [],
    });
    renderPage(<TechniquePage />, { path: "/w/:wsId/attack/:techId", url: `/w/ws_1/attack/${parent.attack_id}` });
    await waitFor(() => expect(api.called("GET /workspaces/ws_1/ttp-reports")).toHaveLength(1));
    const q = nth(api.called("GET /workspaces/ws_1/ttp-reports"), 0).query;
    expect(q.get("attack_id")).toBe(parent.attack_id);
    expect(q.get("include_withdrawn")).toBe("false");
  });
});

// The whole recorded matrix: a technique with a report of its own, a sub-technique the team has
// not reported on, and the counts one threat actor's reports give.
const own = techniques.find((t) => !t.is_subtechnique && t.own_count && !t.sub_count)!;
const quietSub = techniques.find((t) => t.is_subtechnique && !t.own_count && t.tactics.length === 1)!;
const quiet = techniques.find((t) => !t.is_subtechnique && !t.own_count && !t.sub_count)!;
const tacticOf = (t: { tactics: string[] }) => tacticFixture.find((ta) => ta.shortname === nth(t.tactics, 0))!;
const otherTactic = tacticFixture.find((ta) => !own.tactics.includes(ta.shortname))!;
const actor = nth(actors, 1);
const campaign = nth(chart.campaigns, 0);
const actorCounts = techniques.map((t) => ({ ...t, own_count: t.attack_id === own.attack_id ? 1 : 0, sub_count: 0 }));
const never = () => new Promise(() => undefined);

function matrix(routes: Record<string, unknown> = {}, url = "/w/ws_1/attack") {
  const api = mockApi({
    "GET /tactics": tacticFixture,
    "GET /techniques": (call: ApiCall) => (call.query.get("actor_id") ? actorCounts : techniques),
    "GET /workspaces/:ws/chart": chart,
    "GET /threat-actors": actors,
    ...routes,
  });
  renderPage(<AttackPage />, { path: "/w/:wsId/attack", url });
  return api;
}

/** A technique's cell: a link that reads "<ID> <name>…". */
const cell = (t: { attack_id: string; name: string }) =>
  screen.findByRole("link", { name: (name) => name.startsWith(`${t.attack_id} ${t.name}`) });
const columnHead = (tactic: { name: string }) => screen.getByText(tactic.name).parentElement!;
const whose = () => screen.getByRole("combobox", { name: "Whose reports" });

describe("ATT&CK matrix page", () => {
  it("shows a spinner while the matrix loads", () => {
    matrix({ "GET /tactics": never });

    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it.each([{ route: "GET /tactics" }, { route: "GET /techniques" }])(
    "shows a failed $route with a way to try both again",
    async ({ route }) => {
      const api = matrix({ [route]: reply(500, { detail: "Database is down" }) });

      expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load the ATT&CK matrix");
      expect(screen.getByTestId("load-error")).toHaveTextContent("Database is down");
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      await waitFor(() => expect(api.called("GET /tactics")).toHaveLength(2));
      expect(api.called("GET /techniques")).toHaveLength(2);
    },
  );

  it("asks for this workspace's counts, without a filter", async () => {
    const api = matrix();

    await cell(quiet);
    const q = nth(api.called("GET /techniques"), 0).query;
    expect(q.get("workspace_id")).toBe("ws_1");
    expect(q.has("campaign_id")).toBe(false);
    expect(q.has("actor_id")).toBe(false);
  });

  it("heads each tactic's column with its name and description", async () => {
    matrix();

    await cell(quiet);
    expect(columnHead(nth(tacticFixture, 0))).toHaveAttribute("title", nth(tacticFixture, 0).description);
    expect(columnHead(nth(tacticFixture, -1))).toHaveAttribute("title", nth(tacticFixture, -1).description);
  });

  it("links each technique to its page", async () => {
    matrix();

    expect(await cell(quiet)).toHaveAttribute("href", `/w/ws_1/attack/${quiet.attack_id}`);
  });

  it("badges a technique with the team's own reports on it", async () => {
    matrix();

    const badge = within(await cell(own)).getByLabelText(`${own.own_count} TTP report`);
    expect(badge).toHaveTextContent(String(own.own_count));
    expect(badge).not.toHaveTextContent("sub");
  });

  it("has no badge on a technique without reports", async () => {
    matrix();

    expect(within(await cell(quiet)).queryByLabelText(/TTP report/)).not.toBeInTheDocument();
  });

  it("shows the sub-techniques without reports only when asked", async () => {
    matrix();

    await cell(quiet);
    expect(screen.queryByText(quietSub.name)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: "Sub-techniques" }));
    expect(await cell(quietSub)).toHaveAttribute("href", `/w/ws_1/attack/${quietSub.attack_id}`);
  });

  it("finds a technique by name, sub-techniques included", async () => {
    matrix();

    await cell(quiet);
    fireEvent.change(screen.getByPlaceholderText("Find a technique"), { target: { value: quietSub.name } });
    expect(await cell(quietSub)).toBeInTheDocument();
    expect(screen.queryByText(quiet.name)).not.toBeInTheDocument();
  });

  it("offers every threat actor and the link chart's campaigns as filters", async () => {
    matrix();

    await cell(quiet);
    expect(within(whose()).getByRole("option", { name: "All of our TTP reports" })).toBeInTheDocument();
    expect(within(whose()).getByRole("option", { name: campaign.name })).toBeInTheDocument();
    expect(within(whose()).getByRole("option", { name: actor.name })).toBeInTheDocument();
    expect(within(whose()).getAllByRole("option")).toHaveLength(1 + chart.campaigns.length + actors.length);
  });

  it("marks a closed campaign in the filter", async () => {
    matrix({ "GET /workspaces/:ws/chart": { ...chart, campaigns: [{ ...campaign, status: "closed" }] } });

    await cell(quiet);
    expect(within(whose()).getByRole("option", { name: `${campaign.name} (closed)` })).toBeInTheDocument();
  });

  it("still shows the matrix, and says the campaigns failed to load, when the link chart fails", async () => {
    matrix({ "GET /workspaces/:ws/chart": reply(500, { detail: "Chart is down" }) });

    expect(await cell(quiet)).toBeInTheDocument();
    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the campaigns");
    expect(error).toHaveTextContent("Chart is down");
    expect(within(whose()).queryByRole("option", { name: campaign.name })).not.toBeInTheDocument();
    expect(within(whose()).getByRole("option", { name: actor.name })).toBeInTheDocument();
  });

  it("still shows the matrix, and says the threat actors failed to load, when they fail", async () => {
    matrix({ "GET /threat-actors": reply(500, { detail: "Actors are down" }) });

    expect(await cell(quiet)).toBeInTheDocument();
    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the threat actors");
    expect(error).toHaveTextContent("Actors are down");
    expect(within(whose()).queryByRole("option", { name: actor.name })).not.toBeInTheDocument();
    expect(within(whose()).getByRole("option", { name: campaign.name })).toBeInTheDocument();
  });

  it.each([
    {
      what: "campaigns",
      route: "GET /workspaces/:ws/chart",
      called: "GET /workspaces/ws_1/chart",
      sample: chart,
      option: campaign.name,
    },
    {
      what: "threat actors",
      route: "GET /threat-actors",
      called: "GET /threat-actors",
      sample: actors,
      option: actor.name,
    },
  ])("loads the $what again on Try again", async ({ route, called, sample, option }) => {
    const api = matrix({ [route]: failOnce(sample) });
    await cell(quiet);

    fireEvent.click(within(await screen.findByTestId("load-error")).getByRole("button", { name: "Try again" }));

    expect(await within(whose()).findByRole("option", { name: option })).toBeInTheDocument();
    expect(screen.queryByTestId("load-error")).not.toBeInTheDocument();
    expect(api.called(called)).toHaveLength(2);
  });

  it("counts one threat actor's reports and marks the tactics with none as gaps", async () => {
    const api = matrix();

    await cell(quiet);
    fireEvent.change(whose(), { target: { value: `actor:${actor.id}` } });
    await waitFor(() => expect(within(columnHead(tacticOf(own))).getByText("1 seen")).toBeInTheDocument());
    expect(within(columnHead(otherTactic)).getByText("no evidence")).toBeInTheDocument();
    expect(screen.getByText(/stages with none are the gaps/)).toBeInTheDocument();
    expect(nth(api.called("GET /techniques"), -1).query.get("actor_id")).toBe(actor.id);
    expect(whose()).toHaveValue(`actor:${actor.id}`);
  });

  it("opens with the campaign in the address and goes back to all reports", async () => {
    const api = matrix({}, `/w/ws_1/attack?campaign=${campaign.id}`);

    await cell(quiet);
    expect(whose()).toHaveValue(`campaign:${campaign.id}`);
    expect(nth(api.called("GET /techniques"), 0).query.get("campaign_id")).toBe(campaign.id);
    fireEvent.change(whose(), { target: { value: "" } });
    await waitFor(() => expect(api.called("GET /techniques")).toHaveLength(2));
    expect(nth(api.called("GET /techniques"), -1).query.has("campaign_id")).toBe(false);
    expect(screen.queryByText(/stages with none are the gaps/)).not.toBeInTheDocument();
  });

  it("keeps the open system panel when the filter changes (regression W2-FA-15: ?system= was dropped)", async () => {
    mockApi({
      "GET /tactics": tacticFixture,
      "GET /techniques": techniques,
      "GET /workspaces/:ws/chart": chart,
      "GET /threat-actors": actors,
    });
    renderPage(
      <>
        <AttackPage />
        <Address />
      </>,
      { path: "/w/:wsId/attack", url: "/w/ws_1/attack?system=sys_1" },
    );
    await cell(quiet);

    fireEvent.change(whose(), { target: { value: `actor:${actor.id}` } });

    const shown = new URLSearchParams(screen.getByTestId("address").textContent);
    expect(Object.fromEntries(shown)).toEqual({ system: "sys_1", actor: actor.id });
  });
});

/** The page's query string, as the address bar shows it. */
function Address() {
  return <p data-testid="address">{useLocation().search}</p>;
}
