import { describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { DEFAULT_LABELS, makeMe, mockApi, nth, renderPage, reply, type ApiCall } from "../test/render";
import { Cop } from "./Cop";
import workspaces from "../test/fixtures/api/workspaces.json";
import meIntelLead from "../test/fixtures/api/me-intel-lead.json";
import type { CopLinkCandidate, Me } from "@shared/types";
import {
  analyst,
  copRoutes,
  lead,
  linkCandidate,
  map,
  promoteCandidate,
  releases,
  renderCop,
  systems,
} from "./cop/copTestKit";

const me = meIntelLead as unknown as Me;
const w1 = nth(workspaces, 0);
const w2 = nth(workspaces, 1);
const pending = () => new Promise<never>(() => undefined);
const tab = (name: string | RegExp) => screen.getByRole("tab", { name });

describe("COP link candidates", () => {
  it("counts workspaces, not team systems, in the promote toast (defect 35)", async () => {
    // The demo has no shared unlinked value, so the candidate is built here: three team systems in two workspaces.
    const sys = (id: string, w: { id: string; name: string }, label: string) => ({
      id,
      workspace_id: w.id,
      workspace_name: w.name,
      label,
      band: "red" as const,
    });
    const promote: CopLinkCandidate = {
      kind: "promote",
      type: "ip",
      value: "203.0.113.44",
      systems: [sys("sys_a", w1, "c2-a"), sys("sys_b", w1, "c2-b"), sys("sys_c", w2, "c2-c")],
    };
    const api = mockApi({
      "GET /cop/map": { nodes: [], edges: [], lines: [], network_model: "separate_enclaves" },
      "GET /cop/link-candidates": [promote],
      "POST /cop/links": { cop_system_id: "cop_1", system_id: "sys_a", linked: ["sys_b", "sys_c"] },
    });
    renderPage(<Cop />, { me, path: "/cop", url: "/cop?tab=links" });
    fireEvent.click(await screen.findByRole("button", { name: /Promote/ }));
    expect(
      await screen.findByText(
        `203.0.113.44 is now a COP system, linked in 2 ${me.org.labels.workspaces.toLowerCase()}`,
      ),
    ).toBeInTheDocument();
    expect(api.called("POST /cop/links")[0]?.body).toEqual({ system_id: "sys_a", also_link: ["sys_b", "sys_c"] });
  });

  const cop = nth(systems, 0);
  const match = linkCandidate(cop);
  const shared = promoteCandidate(cop);

  it("shows Loading while the candidates load", async () => {
    mockApi(copRoutes({ "GET /cop/link-candidates": pending }));
    renderCop("/cop?tab=links");

    expect(await screen.findByText("Loading…")).toBeInTheDocument();
  });

  it("shows a load error, and loads again on Try again", async () => {
    let fail = true;
    const api = mockApi(
      copRoutes({ "GET /cop/link-candidates": () => (fail ? reply(500, { detail: "Server error" }) : [match]) }),
    );
    renderCop("/cop?tab=links");
    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the link candidates");
    expect(error).toHaveTextContent("Server error");

    fail = false;
    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("button", { name: "Link" })).toBeInTheDocument();
    expect(api.called("GET /cop/link-candidates")).toHaveLength(2);
  });

  it("says there is nothing to link when every match is linked", async () => {
    mockApi(copRoutes());
    renderCop("/cop?tab=links");

    expect(await screen.findByText("Nothing to link")).toBeInTheDocument();
    expect(tab(/Link candidates/)).toHaveTextContent("0");
  });

  it("lists a team system that matches a COP system, with what it matched on", async () => {
    mockApi(copRoutes({ "GET /cop/link-candidates": [match] }));
    renderCop("/cop?tab=links");

    const row = (await screen.findByRole("button", { name: "Link" })).closest("tr")!;
    expect(row).toHaveTextContent(match.system.label);
    expect(row).toHaveTextContent(match.system.workspace_name);
    expect(row).toHaveTextContent(cop.label);
    expect(row).toHaveTextContent(match.matched.join(", "));
    expect(screen.getByText("Matches an existing COP system").closest("h3")).toHaveTextContent("1");
  });

  it("shows the COP system's id when its label is not sent", async () => {
    mockApi(copRoutes({ "GET /cop/link-candidates": [{ ...match, cop_system: null }] }));
    renderCop("/cop?tab=links");

    const row = (await screen.findByRole("button", { name: "Link" })).closest("tr")!;
    expect(row).toHaveTextContent(cop.id);
  });

  it("links the team system to the COP system and reloads the candidates", async () => {
    const api = mockApi(copRoutes({ "GET /cop/link-candidates": [match], "POST /cop/links": {} }));
    renderCop("/cop?tab=links");

    fireEvent.click(await screen.findByRole("button", { name: "Link" }));

    expect(await screen.findByText("Linked to the COP")).toBeInTheDocument();
    expect(api.called("POST /cop/links")[0]?.body).toEqual({ system_id: match.system.id, cop_system_id: cop.id });
    await waitFor(() => expect(api.called("GET /cop/link-candidates")).toHaveLength(2));
  });

  it("shows why a link failed, and keeps the candidate", async () => {
    const api = mockApi(
      copRoutes({
        "GET /cop/link-candidates": [match],
        "POST /cop/links": reply(409, { detail: "The system is already linked to another COP system" }),
      }),
    );
    renderCop("/cop?tab=links");

    fireEvent.click(await screen.findByRole("button", { name: "Link" }));

    expect(await screen.findByText("The system is already linked to another COP system")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Link" })).toBeEnabled();
    expect(api.called("GET /cop/link-candidates")).toHaveLength(1);
  });

  it("lists a value several teams share, with each team's system", async () => {
    mockApi(copRoutes({ "GET /cop/link-candidates": [shared] }));
    renderCop("/cop?tab=links");

    const row = (await screen.findByRole("button", { name: "Promote to the COP" })).closest("tr")!;
    expect(row).toHaveTextContent(shared.value);
    expect(row).toHaveTextContent(shared.systems.map((s) => `${s.label} ${s.workspace_name}`).join(""));
    expect(screen.getByText("Seen by several teams, not in the COP").closest("h3")).toHaveTextContent("1");
  });

  it.each([
    ["the organization's word", lead, `linked in 1 ${lead.org.labels.workspace.toLowerCase()}`],
    [
      "'workspace' when the organization has no word",
      makeMe({ org_roles: ["intel"], org: { labels: { ...DEFAULT_LABELS, workspace: "" } } }),
      "linked in 1 workspace",
    ],
  ])("names one team's workspace in the singular with %s", async (_case, user, text) => {
    const oneTeam = promoteCandidate(cop, [nth(cop.linked, 0)]);
    mockApi(copRoutes({ "GET /cop/link-candidates": [oneTeam], "POST /cop/links": {} }));
    renderCop("/cop?tab=links", user);

    fireEvent.click(await screen.findByRole("button", { name: "Promote to the COP" }));

    expect(await screen.findByText(`${oneTeam.value} is now a COP system, ${text}`)).toBeInTheDocument();
  });

  it("shows why a promotion failed, and reloads the candidates", async () => {
    const api = mockApi(
      copRoutes({
        "GET /cop/link-candidates": [shared],
        "POST /cop/links": reply(409, { detail: "One of the systems is already in the COP" }),
      }),
    );
    renderCop("/cop?tab=links");

    fireEvent.click(await screen.findByRole("button", { name: "Promote to the COP" }));

    expect(await screen.findByText("One of the systems is already in the COP")).toBeInTheDocument();
    await waitFor(() => expect(api.called("GET /cop/link-candidates")).toHaveLength(2));
  });

  it("promotes once when Promote is clicked again after another row's link finished (regression: the rows shared one busy slot)", async () => {
    const api = mockApi(
      copRoutes({
        "GET /cop/link-candidates": [match, shared],
        "POST /cop/links": (call: ApiCall) =>
          (call.body as { also_link?: string[] }).also_link ? new Promise(() => undefined) : {},
      }),
    );
    renderCop("/cop?tab=links");
    const promote = await screen.findByRole("button", { name: "Promote to the COP" });
    fireEvent.click(promote);
    fireEvent.click(screen.getByRole("button", { name: "Link" }));
    expect(await screen.findByText("Linked to the COP")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Promote to the COP" }));

    expect(api.called("POST /cop/links").filter((c) => (c.body as { also_link?: string[] }).also_link)).toHaveLength(1);
  });

  it("refuses to promote a value no team system has, without calling the API", async () => {
    const api = mockApi(copRoutes({ "GET /cop/link-candidates": [{ ...shared, systems: [] }] }));
    renderCop("/cop?tab=links");

    fireEvent.click(await screen.findByRole("button", { name: "Promote to the COP" }));

    expect(await screen.findByText(`No team system has ${shared.value} to promote`)).toBeInTheDocument();
    expect(api.called("POST /cop/links")).toEqual([]);
  });

  it.each([
    ["separate_enclaves", "that team's copy of the COP system in its own enclave"],
    ["shared_network", "the same real machine as the COP system"],
  ])("explains what a link means under the %s network model", async (model, text) => {
    mockApi(copRoutes({ "GET /cop/map": { ...map, network_model: model }, "GET /cop/link-candidates": [match] }));
    renderCop("/cop?tab=links");

    expect(await screen.findByText(new RegExp(text))).toBeInTheDocument();
  });
});

describe("COP page", () => {
  it("offers the Intel lead both Build and New release", async () => {
    mockApi(copRoutes());
    renderCop("/cop", lead);

    expect(await screen.findByRole("button", { name: "Build from a CSV or diagram" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New release" })).toBeInTheDocument();
  });

  it("offers an analyst Build but not New release", async () => {
    mockApi(copRoutes());
    renderCop("/cop", analyst);

    expect(await screen.findByRole("button", { name: "Build from a CSV or diagram" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New release" })).not.toBeInTheDocument();
  });

  it("names the cell and the teams in the organization's words", async () => {
    mockApi(copRoutes());
    renderCop("/cop", lead);

    const sub = await screen.findByText(/knows about the whole exercise network/);
    expect(sub).toHaveTextContent(`What the ${lead.org.labels.intel_cell} knows`);
    expect(sub).toHaveTextContent(`released to ${lead.org.labels.workspaces.toLowerCase()} by layer`);
  });

  it("says 'workspaces' when the organization has no word for them", async () => {
    mockApi(copRoutes());
    renderCop("/cop", makeMe({ org_roles: ["intel"], org: { labels: { ...DEFAULT_LABELS, workspaces: "" } } }));

    expect(await screen.findByText(/released to workspaces by layer/)).toBeInTheDocument();
  });

  it.each([
    ["separate_enclaves", "Separate enclaves."],
    ["shared_network", "Shared network."],
  ])("explains what a COP system stands for under the %s model", async (model, title) => {
    mockApi(copRoutes({ "GET /cop/map": { ...map, network_model: model } }));
    renderCop();

    expect(await screen.findByText(title)).toBeInTheDocument();
  });

  it("explains no network model until the map has loaded", async () => {
    mockApi(copRoutes({ "GET /cop/map": pending }));
    renderCop();

    expect(await screen.findByText("Loading…")).toBeInTheDocument();
    expect(screen.queryByText("Separate enclaves.")).not.toBeInTheDocument();
    expect(screen.queryByText("Shared network.")).not.toBeInTheDocument();
  });

  it("counts the COP systems and the link candidates on their tabs", async () => {
    mockApi(copRoutes({ "GET /cop/link-candidates": [linkCandidate(nth(systems, 0))] }));
    renderCop();

    await waitFor(() => expect(tab(/COP systems/)).toHaveTextContent(`COP systems${map.nodes.length}`));
    await waitFor(() => expect(tab(/Link candidates/)).toHaveTextContent("Link candidates1"));
  });

  it("opens the tab named in the URL", async () => {
    mockApi(copRoutes());
    renderCop("/cop?tab=releases");

    expect(await screen.findByText(`#${nth(releases, 0).number}`)).toBeInTheDocument();
    expect(tab("Releases")).toHaveAttribute("aria-selected", "true");
  });

  it("switches tabs, and back to the map", async () => {
    mockApi(copRoutes());
    renderCop();
    await screen.findByRole("group", { name: "Network map" });

    fireEvent.click(tab(/COP systems/));
    expect(await screen.findByRole("button", { name: "New COP system" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Network map" })).not.toBeInTheDocument();

    fireEvent.click(tab("Map"));
    expect(await screen.findByRole("group", { name: "Network map" })).toBeInTheDocument();
    expect(tab("Map")).toHaveAttribute("aria-selected", "true");
  });

  it("shows no tab's content for a tab it does not know", async () => {
    const api = mockApi(copRoutes());
    renderCop("/cop?tab=history");
    await waitFor(() => expect(api.called("GET /cop/map")).toHaveLength(1));

    expect(screen.getAllByRole("tab").filter((t) => t.getAttribute("aria-selected") === "true")).toEqual([]);
    expect(screen.queryByRole("group", { name: "Network map" })).not.toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });
});
