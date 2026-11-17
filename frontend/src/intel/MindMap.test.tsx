import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { failOnce, mockApi, nth, renderPage, reply } from "../test/render";
import chartSample from "../test/fixtures/api/workspace-chart.json";
import workspaces from "../test/fixtures/api/workspaces.json";
import { typeLabel } from "@shared/observables/labels";
import type { ChartData, ChartGroup } from "@shared/types";
import { lead, lookups, never } from "./intelTestKit";
import { MindMap } from "./MindMap";

const chart = chartSample as unknown as ChartData;
const team = nth(workspaces, 0);
const CHART_URL = `GET /workspaces/${team.id}/chart`;
const campaign = nth(chart.campaigns, 0);
const named = chart.groups.find((g) => g.campaign_id === campaign.id)!;
const unnamed = chart.groups.find((g) => g.campaign_id === null)!;
const link = nth(chart.links, 0);
const boardOf = (id: string) => chart.boards.find((b) => b.id === id)!;
const observableOf = (id: string) => chart.observables.find((o) => o.id === id)!;
/** A board's link text, as the mind map lists it: "#n title". */
const boardName = (id: string) => `#${boardOf(id).number} ${boardOf(id).title}`;

/** Open the mind map of the recorded team, with the routes `over` replaces or adds. */
function openMindMap(over: Record<string, unknown> = {}): ReturnType<typeof mockApi> {
  const api = mockApi({ ...lookups, "GET /workspaces/:id/chart": chart, ...over });
  renderPage(<MindMap />, { me: lead, path: "/w/:wsId/mindmap", url: `/w/${team.id}/mindmap` });
  return api;
}

const section = (name: string) => screen.findByRole("region", { name });

describe("Intel mind map: what it shows", () => {
  it("names the team's mind map from the chart of the workspace in the address", async () => {
    const api = openMindMap();

    expect(await screen.findByRole("heading", { level: 1, name: `Mind map · ${team.name}` })).toBeInTheDocument();
    expect(screen.getByText(/^The team's mind map as the team sees it: its campaigns/)).toBeInTheDocument();
    await section("Campaigns");
    expect(api.called(CHART_URL)).toHaveLength(1);
  });

  it("shows the campaign's confidence, state, suspected actor and theory", async () => {
    openMindMap();

    const card = within(within(await section("Campaigns")).getByRole("article", { name: campaign.name }));

    expect(card.getByText(campaign.confidence)).toBeInTheDocument();
    expect(card.getByText("open")).toBeInTheDocument();
    expect(card.getByText(`Suspected actor: ${campaign.threat_actor!.name}`)).toBeInTheDocument();
    expect(card.getByText("What the team thinks is happening · Outline from the boards")).toBeInTheDocument();
    expect(card.getByText(nth(campaign.draft.text.split("\n"), 0), { exact: false })).toBeInTheDocument();
  });

  it("marks a closed campaign closed", async () => {
    const closed = chart.groups.map((g): ChartGroup => (g.id === named.id ? { ...g, closed: true } : g));
    openMindMap({ "GET /workspaces/:id/chart": { ...chart, groups: closed } });

    const card = within(within(await section("Campaigns")).getByRole("article", { name: campaign.name }));

    expect(card.getByText("closed")).toBeInTheDocument();
    expect(card.queryByText("open")).not.toBeInTheDocument();
  });

  it.each([
    ["the campaign", "Campaigns", campaign.name, named],
    ["the unnamed group", "Connected groups", "Unnamed group", unnamed],
  ])(
    "lists %s's boards, each a link to its reader, and the observables that join them",
    async (_case, part, name, group) => {
      openMindMap();

      const card = within(within(await section(part)).getByRole("article", { name }));

      const boards = card.getAllByRole("link", { name: /^#\d+ / });
      expect(boards.map((a) => a.textContent)).toEqual(group.board_ids.map(boardName));
      expect(boards.map((a) => a.getAttribute("href"))).toEqual(group.board_ids.map((id) => `/b/${id}`));
      const joinedBy = within(card.getByText("Joined by").parentElement!);
      expect(joinedBy.getAllByRole("listitem").map((li) => li.textContent)).toEqual(
        group.observable_ids.map(observableOf).map((o) => `${typeLabel(o.type)}: ${o.value}`),
      );
    },
  );

  it("shows a link people set between two boards on both boards' rows", async () => {
    openMindMap();
    const card = within(within(await section("Campaigns")).getByRole("article", { name: campaign.name }));

    const from = card.getByRole("link", { name: boardName(link.from) }).closest("li")!;
    const to = card.getByRole("link", { name: boardName(link.to) }).closest("li")!;

    expect(from).toHaveTextContent(`same campaign as #${boardOf(link.to).number}: ${link.note}`);
    expect(within(from).getByRole("link", { name: `#${boardOf(link.to).number}` })).toHaveAttribute(
      "href",
      `/b/${link.to}`,
    );
    expect(to).toHaveTextContent(`same campaign as #${boardOf(link.from).number}: ${link.note}`);
  });

  it("lists the boards in no group on their own", async () => {
    openMindMap({ "GET /workspaces/:id/chart": { ...chart, groups: [named] } });

    const alone = within(await section("Boards on their own"));

    expect(alone.getAllByRole("link").map((a) => a.textContent)).toEqual(unnamed.board_ids.map(boardName));
    expect(screen.queryByRole("region", { name: "Connected groups" })).not.toBeInTheDocument();
  });

  it("offers to name a group as a campaign, and to edit or forget a named one, but nothing else", async () => {
    openMindMap();
    await section("Campaigns");

    expect(screen.getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual([
      "Back",
      ...chart.campaigns.flatMap(() => ["Edit the campaign", "Forget the name…"]),
      ...chart.groups.filter((g) => !g.campaign_id).map(() => "Name it as a campaign"),
    ]);
  });

  it("says who named the campaign: the team, or the Intel cell", async () => {
    const byIntel = { ...campaign, created_by: { name: "Ian Intel", cell: "intel" as const } };
    openMindMap({ "GET /workspaces/:id/chart": { ...chart, campaigns: [byIntel] } });

    const card = within(within(await section("Campaigns")).getByRole("article", { name: campaign.name }));

    expect(card.getByText(/Named by Ian Intel \(Fusion cell\)/)).toBeInTheDocument();
  });

  it("names a connected group as a campaign, with the cell's theory, in one request", async () => {
    const api = openMindMap({ "POST /workspaces/:id/campaigns": { ...campaign, id: "cmp_new" } });
    const card = within(within(await section("Connected groups")).getAllByRole("article")[0]!);

    fireEvent.click(card.getByRole("button", { name: "Name it as a campaign" }));
    fireEvent.change(card.getByLabelText("Campaign name"), { target: { value: "Port loader" } });
    fireEvent.change(card.getByLabelText(/^Theory/), { target: { value: "One loader across two hosts." } });
    fireEvent.click(card.getByRole("button", { name: "Name the campaign" }));

    await vi.waitFor(() => expect(api.called(`POST /workspaces/${team.id}/campaigns`)).toHaveLength(1));
    expect(api.called(`POST /workspaces/${team.id}/campaigns`)[0]!.body).toEqual({
      name: "Port loader",
      board_ids: unnamed.board_ids,
      confidence: "suspected",
      threat_actor_id: null,
      theory_text: "One loader across two hosts.",
    });
  });

  it("takes the theory back to the assistant's draft when the cell empties it", async () => {
    const own = { ...campaign, theory_mode: "own" as const, theory_text: "One loader." };
    const api = openMindMap({
      "GET /workspaces/:id/chart": { ...chart, campaigns: [own] },
      "PATCH /campaigns/:id": own,
    });
    const card = within(within(await section("Campaigns")).getByRole("article", { name: campaign.name }));

    fireEvent.click(card.getByRole("button", { name: "Edit the campaign" }));
    fireEvent.change(card.getByLabelText(/^Theory/), { target: { value: "" } });
    fireEvent.click(card.getByRole("button", { name: "Save" }));

    await vi.waitFor(() => expect(api.called(`PATCH /campaigns/${campaign.id}`)).toHaveLength(1));
    expect(api.called(`PATCH /campaigns/${campaign.id}`)[0]!.body).toEqual({ theory_mode: "ai" });
  });

  it("changes only what was edited on a named campaign", async () => {
    const api = openMindMap({ "PATCH /campaigns/:id": campaign });
    const card = within(within(await section("Campaigns")).getByRole("article", { name: campaign.name }));

    fireEvent.click(card.getByRole("button", { name: "Edit the campaign" }));
    fireEvent.change(card.getByRole("combobox", { name: "Confidence" }), { target: { value: "confirmed" } });
    fireEvent.click(card.getByRole("button", { name: "Save" }));

    await vi.waitFor(() => expect(api.called(`PATCH /campaigns/${campaign.id}`)).toHaveLength(1));
    expect(api.called(`PATCH /campaigns/${campaign.id}`)[0]!.body).toEqual({ confidence: "confirmed" });
  });

  it("forgets a named campaign once confirmed", async () => {
    const api = openMindMap({ "DELETE /campaigns/:id": { ok: true } });
    const card = within(within(await section("Campaigns")).getByRole("article", { name: campaign.name }));

    fireEvent.click(card.getByRole("button", { name: "Forget the name…" }));
    fireEvent.click(await screen.findByRole("button", { name: "Forget it" }));

    await vi.waitFor(() => expect(api.called(`DELETE /campaigns/${campaign.id}`)).toHaveLength(1));
  });
});

describe("Intel mind map: states", () => {
  it("shows a spinner while the mind map loads", async () => {
    openMindMap({ "GET /workspaces/:id/chart": never });

    expect(await screen.findByText("Loading…")).toBeInTheDocument();
  });

  it("says the team has no boards yet, in the organization's words", async () => {
    openMindMap({ "GET /workspaces/:id/chart": { ...chart, boards: [], groups: [], campaigns: [], links: [] } });

    expect(await screen.findByText(`No ${lead.org.labels.investigations.toLowerCase()} yet`)).toBeInTheDocument();
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
  });

  it("says the mind map was not found, with the API's reason", async () => {
    openMindMap({ "GET /workspaces/:id/chart": reply(404, { detail: "Workspace not found" }) });

    expect(await screen.findByText("Mind map not found")).toBeInTheDocument();
    expect(screen.getByText("Workspace not found")).toBeInTheDocument();
    expect(screen.queryByTestId("load-error")).not.toBeInTheDocument();
  });

  it("shows a load error, and loads the mind map again on Try again", async () => {
    const api = openMindMap({ "GET /workspaces/:id/chart": failOnce(chart) });
    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the mind map");
    expect(error).toHaveTextContent("Server error");

    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await section("Campaigns")).toBeInTheDocument();
    expect(api.called(CHART_URL)).toHaveLength(2);
  });
});
