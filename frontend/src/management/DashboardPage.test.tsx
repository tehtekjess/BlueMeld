import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockApi, renderPage, reply } from "../test/render";
import { DashboardPage } from "./DashboardPage";
import { toasts } from "./managementTestKit";
import dashboard from "../test/fixtures/api/management-dashboard.json";
import meManagement from "../test/fixtures/api/me-management.json";
import type { ManagementDashboard, Me, Version } from "@shared/types";

const me = meManagement as unknown as Me;
const spider = dashboard.actors.find((g) => g.actor.name === "INVOICE SPIDER")!;
const waiting = spider.awaiting_decision.find((v) => v.can_decide)!;

describe("Management dashboard", () => {
  it("keeps the bulk-accept dialog open and shows the error when accepting fails (regression: it closed)", async () => {
    const user = userEvent.setup({ delay: null });
    const api = mockApi({
      "GET /management/dashboard": dashboard,
      "GET /teams": [],
      "POST /management/versions/accept": reply(500, { detail: "The database is busy; try again" }),
    });
    renderPage(<DashboardPage />, { me, path: "/" });
    await user.click(await screen.findByRole("checkbox", { name: `Select ${waiting.key}` }));
    await user.click(screen.getByRole("button", { name: /Accept selected/ }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Accept" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("The database is busy; try again");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(api.called("POST /management/versions/accept")[0]?.body).toEqual({ version_ids: [waiting.id] });
  });

  it("lists what the server skipped, per id, and closes the dialog", async () => {
    const user = userEvent.setup({ delay: null });
    mockApi({
      "GET /management/dashboard": dashboard,
      "GET /teams": [],
      "POST /management/versions/accept": {
        accepted: [],
        skipped: [{ id: waiting.id, reason: "This version is not awaiting a decision" }],
      },
    });
    renderPage(<DashboardPage />, { me, path: "/" });
    await user.click(await screen.findByRole("checkbox", { name: `Select ${waiting.key}` }));
    await user.click(screen.getByRole("button", { name: /Accept selected/ }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Accept" }));
    expect(await screen.findByText(`${waiting.key}: This version is not awaiting a decision`)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("labels the actor's footprint with the organization's name for teams", async () => {
    mockApi({ "GET /management/dashboard": dashboard, "GET /teams": [] });
    renderPage(<DashboardPage />, { me, path: "/" });
    const terms = (await screen.findAllByRole("term")).map((t) => t.textContent);
    expect(terms).toContain(me.org.labels.workspaces); // "Blue teams" in the demo, not a hard-coded "Teams"
    expect(terms).not.toContain("Teams");
  });

  it("shows a load error instead of spinning forever when the dashboard fails to load", async () => {
    mockApi({ "GET /management/dashboard": reply(500, { detail: "Internal Server Error" }), "GET /teams": [] });
    renderPage(<DashboardPage />, { me, path: "/" });
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load the dashboard");
    expect(screen.queryByText("Loading…")).not.toBeInTheDocument();
  });
});

const recorded = dashboard as unknown as ManagementDashboard;
const group = recorded.actors[0]!;
const busy = recorded.teams[0]!;
const idle = recorded.teams[1]!;
// a second report awaiting a decision, so there is more than one to select
const second: Version = { ...group.awaiting_decision[0]!, id: `${waiting.id}_2`, key: "BLUE1-T7" };
const empty: ManagementDashboard = {
  ...recorded,
  actors: [],
  teams: [],
  awaiting_decision: [],
  accepted_count: 0,
  action_requests_awaiting: 0,
  versions_over_time: [],
  tlp_counts: {},
};

function openDashboard(data: ManagementDashboard = recorded, url = "/", routes: Record<string, unknown> = {}) {
  const api = mockApi({ "GET /management/dashboard": data, "GET /teams": [], ...routes });
  renderPage(<DashboardPage />, { me, path: "/", url });
  return api;
}

const tile = (label: string) => screen.getByText(label).closest(".stat")!;
const awaitingTile = () => screen.getByRole("link", { name: /Awaiting your decision/ });
/** The value of one row of an actor's footprint ("Seen", "Techniques", ...). */
const footprint = (section: HTMLElement, term: string) =>
  within(section)
    .getAllByRole("term")
    .find((t) => t.textContent === term)!.nextElementSibling as HTMLElement;

describe("Management dashboard by threat actor", () => {
  it("shows the actor with its brief, its reports and its footprint", async () => {
    openDashboard();
    const section = (await screen.findByRole("link", { name: group.actor!.name })).closest("section")!;
    expect(within(section).getByRole("link", { name: /Actor page/ })).toHaveAttribute(
      "href",
      `/actors/${group.actor!.id}`,
    );
    expect(within(section).getByText(`also known as ${group.actor!.aliases.join(", ")}`)).toBeInTheDocument();
    const brief = within(section).getByRole("link", { name: /Actor brief v1/ });
    expect(brief).toHaveAttribute("href", `/briefs/${group.latest_brief!.id}`);
    expect(brief).toHaveTextContent("not yet acknowledged");
    expect(footprint(section, "Own systems")).toHaveTextContent(group.blue_systems.join(", "));
    expect(footprint(section, "Techniques")).toHaveTextContent(group.techniques.join(""));
    expect(footprint(section, "Seen")).toHaveTextContent("→");
  });

  it("shows a few accepted reports, and all of them on request", async () => {
    const user = userEvent.setup({ delay: null });
    openDashboard();
    const toggle = await screen.findByRole("button", { name: `Show all ${group.accepted.length}` });
    const accepted = toggle.closest<HTMLElement>(".mg-block")!;
    expect(within(accepted).getAllByRole("link")).toHaveLength(3);
    await user.click(toggle);
    expect(within(accepted).getAllByRole("link")).toHaveLength(group.accepted.length);
    expect(toggle).toHaveTextContent("Show fewer");
  });

  it("shows a group without an actor, a brief, dates or systems", async () => {
    const bare = {
      ...group,
      actor: null,
      latest_brief: null,
      first_seen: null,
      last_seen: null,
      workspaces: [],
      blue_systems: [],
    };
    openDashboard({ ...recorded, actors: [bare] });
    const section = (await screen.findByText("No actor assigned")).closest("section")!;
    expect(within(section).queryByRole("link", { name: /Actor page/ })).not.toBeInTheDocument();
    expect(within(section).queryByText("No published brief yet.")).not.toBeInTheDocument();
    expect(within(section).getAllByText("—")).toHaveLength(3);
  });

  it("shows an acknowledged brief, an actor without a brief, and a proposed actor", async () => {
    const proposed = { ...group.actor!, id: "ta_proposed", name: "NEW CLUSTER", curation: "proposed", aliases: [] };
    openDashboard({
      ...recorded,
      actors: [
        { ...group, latest_brief: { ...group.latest_brief!, acknowledged: true } },
        { ...group, actor: proposed as typeof group.actor, latest_brief: null },
      ],
    });
    expect(await screen.findByRole("link", { name: /Actor brief v1/ })).not.toHaveTextContent("not yet");
    expect(screen.getByText("No published brief yet.")).toBeInTheDocument();
    expect(screen.getByText("proposed by a team")).toBeInTheDocument();
  });

  it("selects every report awaiting a decision and accepts them together", async () => {
    const user = userEvent.setup({ delay: null });
    const api = openDashboard(
      { ...recorded, actors: [{ ...group, awaiting_decision: [...group.awaiting_decision, second] }] },
      "/",
      { "POST /management/versions/accept": { accepted: [waiting.id, second.id], skipped: [] } },
    );
    await user.click(await screen.findByRole("checkbox", { name: "Select all" }));
    await user.click(screen.getByRole("button", { name: "Accept selected (2)" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent(`Accept 2 reports for ${group.actor!.name}?`);
    await user.click(within(dialog).getByRole("button", { name: "Accept" }));
    expect(await within(toasts()).findByText("Accepted 2 reports")).toBeInTheDocument();
    expect(api.called("POST /management/versions/accept")[0]?.body).toEqual({ version_ids: [waiting.id, second.id] });
    expect(screen.getByRole("button", { name: "Accept selected" })).toBeDisabled();
  });

  it("offers Accept selected disabled until a report is ticked", async () => {
    const user = userEvent.setup({ delay: null });
    openDashboard();
    const accept = await screen.findByRole("button", { name: "Accept selected" });
    expect(accept).toBeDisabled();

    await user.click(screen.getByRole("checkbox", { name: `Select ${waiting.key}` }));

    expect(screen.getByRole("button", { name: "Accept selected (1)" })).toBeEnabled();
  });

  it("offers no Accept selected when no report can be decided any more", async () => {
    openDashboard({
      ...recorded,
      actors: [{ ...group, awaiting_decision: group.awaiting_decision.map((v) => ({ ...v, can_decide: false })) }],
    });

    expect(await screen.findByRole("checkbox", { name: `Select ${waiting.key}` })).toBeDisabled();
    expect(screen.queryByRole("button", { name: /Accept selected/ })).not.toBeInTheDocument();
  });

  it("says how many were accepted and how many skipped", async () => {
    const user = userEvent.setup({ delay: null });
    openDashboard(
      { ...recorded, actors: [{ ...group, awaiting_decision: [...group.awaiting_decision, second] }] },
      "/",
      {
        "POST /management/versions/accept": {
          accepted: [waiting.id],
          skipped: [{ id: second.id, reason: "This version is not awaiting a decision" }],
        },
      },
    );
    await user.click(await screen.findByRole("checkbox", { name: "Select all" }));
    await user.click(screen.getByRole("button", { name: "Accept selected (2)" }));

    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Accept" }));

    expect(await within(toasts()).findByText("Accepted 1; 1 skipped")).toBeInTheDocument();
    expect(screen.getByText(`${second.key}: This version is not awaiting a decision`)).toBeInTheDocument();
  });

  it("does not let a report that is no longer awaiting a decision be selected", async () => {
    openDashboard({
      ...recorded,
      actors: [{ ...group, awaiting_decision: [...group.awaiting_decision, { ...second, can_decide: false }] }],
    });
    expect(await screen.findByRole("checkbox", { name: `Select ${second.key}` })).toBeDisabled();
    expect(screen.queryByRole("checkbox", { name: "Select all" })).not.toBeInTheDocument();
  });

  it("says how many were skipped, and why, when the server gives a structured reason", async () => {
    const user = userEvent.setup({ delay: null });
    openDashboard(recorded, "/", {
      "POST /management/versions/accept": { accepted: [], skipped: [{ id: waiting.id, reason: { code: "stale" } }] },
    });
    await user.click(await screen.findByRole("checkbox", { name: `Select ${waiting.key}` }));
    await user.click(screen.getByRole("button", { name: /Accept selected/ }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Accept" }));
    expect(await screen.findByText(`${waiting.key}: {"code":"stale"}`)).toBeInTheDocument();
  });

  it("narrows the reports to the chosen TLP levels", async () => {
    const user = userEvent.setup({ delay: null });
    openDashboard({ ...recorded, tlp_counts: { ...recorded.tlp_counts, GREEN: 1 } });
    await user.click(await screen.findByRole("button", { name: /GREEN/ }));
    expect(screen.getByText("No reports at the selected TLP levels")).toBeInTheDocument();
    expect(within(awaitingTile()).getByText("nothing waiting")).toBeInTheDocument();
  });

  it("shows an empty dashboard", async () => {
    openDashboard(empty);
    expect(await screen.findByText("No reports yet")).toBeInTheDocument();
    expect(screen.getByText(/as soon as the Fusion cell forwards them/)).toBeInTheDocument();
    expect(screen.getByText("Nothing forwarded yet.")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Filter by TLP" })).not.toBeInTheDocument();
  });

  it("counts open investigations across the teams and highlights urgent action requests", async () => {
    openDashboard({ ...recorded, urgent_action_requests: 2 });
    await screen.findByText("Open investigations");
    expect(tile("Open investigations")).toHaveTextContent(`${recorded.open_investigations}across 2 blue teams`);
    expect(within(screen.getByRole("link", { name: /Action requests/ })).getByText("2 urgent")).toBeInTheDocument();
    expect(within(awaitingTile()).getByText("reports ready to read")).toBeInTheDocument();
  });

  it("counts the urgent requests still with the Intel cell, which Management sees from the start", async () => {
    openDashboard({ ...recorded, urgent_waiting_for_intel: 1 });

    const actions = await screen.findByRole("link", { name: /Action requests/ });

    expect(actions).toHaveTextContent(/1 urgent with the Fusion cell/);
  });

  it("charts the last 16 weeks, labelling every other week when there are many", async () => {
    const weeks: [string, number][] = Array.from({ length: 20 }, (_, i) => [`2026-W${String(i + 10)}`, i % 6]);
    openDashboard({ ...recorded, versions_over_time: weeks });
    const chart = await screen.findByRole("img", { name: "TTP reports forwarded per week" });
    expect(chart.querySelectorAll("rect")).toHaveLength(16);
    expect(within(chart).getByText("2026-W29: 1 report")).toBeInTheDocument();
    expect(within(chart).getByText("2026-W28: 0 reports")).toBeInTheDocument();
    expect(within(chart).queryByText("2026-W13: 3 reports")).not.toBeInTheDocument();
    expect(within(chart).getAllByText(/^W\d+$/)).toHaveLength(8);
  });
});

describe("Management dashboard by team", () => {
  it("scores what each team delivered and lists the reports of the teams that sent some", async () => {
    const user = userEvent.setup({ delay: null });
    openDashboard();
    await user.click(await screen.findByRole("tab", { name: "By blue team" }));
    const rows = within(screen.getByRole("table")).getAllByRole("row").slice(1);
    expect(
      rows.map((r) =>
        within(r)
          .getAllByRole("cell")
          .map((c) => c.textContent),
      ),
    ).toEqual([
      [busy.team.name, `${busy.team.code}-T…`, "5", "1", "4", "0", "0 m"],
      [idle.team.name, `${idle.team.code}-T…`, "0", "0", "0", "0", "—"],
    ]);
    expect(screen.getByText(/reports the Fusion cell forwarded to you/)).toBeInTheDocument();
    expect(document.getElementById(`team-${busy.team.id}`)).toBeInTheDocument();
    expect(document.getElementById(`team-${idle.team.id}`)).toBeNull();
  });

  it("jumps to a team's reports from its row, by click or Enter, but not for a team with none", async () => {
    const user = userEvent.setup({ delay: null });
    const scroll = vi.spyOn(Element.prototype, "scrollIntoView");
    openDashboard(recorded, "/?by=team");
    const rows = within(await screen.findByRole("table")).getAllByRole("row");
    await user.click(rows[1]!);
    expect(scroll.mock.contexts).toEqual([document.getElementById(`team-${busy.team.id}`)]);
    fireEvent.keyDown(rows[1]!, { key: "Enter" });
    expect(scroll).toHaveBeenCalledTimes(2);
    await user.click(rows[2]!);
    fireEvent.keyDown(rows[2]!, { key: "Enter" });
    expect(scroll).toHaveBeenCalledTimes(2);
  });

  it("says which columns the TLP filter narrows, and goes back to the actors", async () => {
    const user = userEvent.setup({ delay: null });
    openDashboard({ ...recorded, tlp_counts: { ...recorded.tlp_counts, GREEN: 1 } }, "/?by=team");
    await user.click(await screen.findByRole("button", { name: /GREEN/ }));
    expect(screen.getByText(/The TLP filter narrows the awaiting and accepted columns only\./)).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "By threat actor" }));
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.getByText("No reports at the selected TLP levels")).toBeInTheDocument();
  });

  it("accepts a team's reports together from the team view", async () => {
    const user = userEvent.setup({ delay: null });
    const teamReport = busy.awaiting_decision[0]!;
    const api = openDashboard(recorded, "/?by=team", {
      "POST /management/versions/accept": { accepted: [teamReport.id], skipped: [] },
    });
    await user.click(await screen.findByRole("checkbox", { name: `Select ${teamReport.key}` }));
    await user.click(screen.getByRole("button", { name: "Accept selected (1)" }));
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByRole("heading", { name: `Accept 1 report from ${busy.team.name}?` }),
    ).toBeInTheDocument();
    expect(dialog).toHaveTextContent(teamReport.key);

    await user.click(within(dialog).getByRole("button", { name: "Accept" }));

    expect(await within(toasts()).findByText("Accepted 1 report")).toBeInTheDocument();
    expect(api.called("POST /management/versions/accept")[0]?.body).toEqual({ version_ids: [teamReport.id] });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("says when there are no teams, in the organization's words", async () => {
    openDashboard(empty, "/?by=team");
    expect(await screen.findByText("No blue teams yet")).toBeInTheDocument();
  });
});

describe("Management dashboard: what a bulk accept skipped", () => {
  it("regression: names a skipped report by its key after it left the dashboard", async () => {
    const user = userEvent.setup({ delay: null });
    const data = dashboard as unknown as ManagementDashboard;
    // once someone else returned it, the version leaves the awaiting lists (and its group may go with it)
    const after: ManagementDashboard = {
      ...data,
      awaiting_decision: data.awaiting_decision.filter((v) => v.id !== waiting.id),
      actors: data.actors.map((g) => ({
        ...g,
        awaiting_decision: g.awaiting_decision.filter((v) => v.id !== waiting.id),
      })),
    };
    let done = false;
    mockApi({
      "GET /management/dashboard": () => (done ? after : data),
      "GET /teams": [],
      "POST /management/versions/accept": () => {
        done = true;
        return { accepted: [], skipped: [{ id: waiting.id, reason: "This version is not awaiting a decision" }] };
      },
    });
    renderPage(<DashboardPage />, { me, path: "/" });
    await user.click(await screen.findByRole("checkbox", { name: `Select ${waiting.key}` }));
    await user.click(screen.getByRole("button", { name: /Accept selected/ }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Accept" }));

    await waitFor(() =>
      expect(screen.queryByRole("checkbox", { name: `Select ${waiting.key}` })).not.toBeInTheDocument(),
    );
    expect(screen.getByText(`${waiting.key}: This version is not awaiting a decision`)).toBeInTheDocument();
  });
});
