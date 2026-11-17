import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { failOnce, mockApi, renderPage, reply, type ApiCall } from "../test/render";
import { ActorPage } from "./ActorPage";
import { ActorsPage } from "./ActorsPage";
import { me, withLabels } from "./managementTestKit";
import actor from "../test/fixtures/api/management-actor.json";
import actorsFixture from "../test/fixtures/api/threat-actors.json";
import replay from "../test/fixtures/api/intel-actor-replay.json";
import type { ActorProfile, Me, ThreatActor } from "@shared/types";

vi.mock("@shared/map/NetworkCanvas", async () => ({ NetworkCanvas: (await import("./managementTestKit")).FakeCanvas }));

// Someone who holds both roles: the server answers in the Intel shape unless asked for Management's.
const both: Me = {
  ...me,
  org_roles: ["intel", "management"],
  roles: ["intel", "management"],
  apps: ["intel", "management"],
};
const intelShape = { ...actor, versions: undefined, ttp_reports: [] };
const byView = (call: ApiCall) => (call.query.get("view") === "management" ? actor : intelShape);
const profile = actor as unknown as ActorProfile;
const brief = profile.brief_versions[0]!;
const actors = actorsFixture as unknown as ThreatActor[];

function openActor(a: unknown = profile, routes: Record<string, unknown> = {}, who: Me = me) {
  const api = mockApi({
    "GET /threat-actors/:id": a,
    "GET /management/acknowledgements": [],
    "GET /teams": [],
    ...routes,
  });
  renderPage(<ActorPage />, { me: who, path: "/actors/:id", url: `/actors/${profile.id}` });
  return api;
}

const section = (heading: string) => screen.getByRole("heading", { name: heading }).closest<HTMLElement>(".panel")!;

describe("Management threat actor page", () => {
  it("asks for the Management view, so a user who also holds the Intel role sees the reports and the replay (regression)", async () => {
    const api = mockApi({ "GET /threat-actors/:id": byView, "GET /management/acknowledgements": [], "GET /teams": [] });
    renderPage(<ActorPage />, { me: both, path: "/actors/:id", url: `/actors/${actor.id}` });
    await screen.findByRole("heading", { name: new RegExp(actor.name) });
    const reports = screen.getByRole("heading", { name: "Reports" }).closest("section")!;
    for (const v of actor.versions) expect(within(reports).getByText(v.key)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Replay this actor's activity/ })).toBeEnabled();
    expect(api.called(`GET /threat-actors/${actor.id}`)[0]?.query.get("view")).toBe("management");
  });

  it("asks for the Management list of actors", async () => {
    const api = mockApi({ "GET /threat-actors": [actor] });
    renderPage(<ActorsPage />, { me: both, path: "/actors" });
    expect(await screen.findByText(actor.name)).toBeInTheDocument();
    expect(api.called("GET /threat-actors")[0]?.query.get("view")).toBe("management");
  });

  it("says the actor is not available on 404, and shows a load error otherwise", async () => {
    mockApi({
      "GET /threat-actors/:id": reply(404, { detail: "Threat actor not found" }),
      "GET /management/acknowledgements": [],
    });
    const first = renderPage(<ActorPage />, { me, path: "/actors/:id", url: "/actors/ta_x" });
    expect(await screen.findByText("This actor is not available")).toBeInTheDocument();
    first.unmount();
    mockApi({
      "GET /threat-actors/:id": reply(500, { detail: "Internal Server Error" }),
      "GET /management/acknowledgements": [],
    });
    renderPage(<ActorPage />, { me, path: "/actors/:id", url: "/actors/ta_x" });
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load this actor");
  });

  it("shows who the actor is, what it did, where, and its reports by decision", async () => {
    openActor();
    expect(await screen.findByText("Activity cluster")).toBeInTheDocument();
    expect(screen.getByText(`Also known as ${profile.aliases.join(", ")}`)).toBeInTheDocument();
    expect(screen.getByText(profile.description)).toBeInTheDocument();
    expect(screen.getByText("Awaiting your decision", { selector: ".row" }).nextElementSibling).toHaveTextContent("1");
    expect(within(section("What it did")).getAllByRole("row")).toHaveLength(profile.summary.techniques.length);
    expect(within(section("Where")).getByText(profile.summary.workspaces[0]!.name)).toBeInTheDocument();
    const reports = section("Reports");
    expect(
      within(reports)
        .getAllByText(/./, { selector: ".section-title" })
        .map((t) => t.textContent),
    ).toEqual(["Awaiting your decision", "Accepted"]);
    expect(within(reports).getAllByRole("link")).toHaveLength(profile.versions!.length);
  });

  it("lists the published briefs with whether this user acknowledged each", async () => {
    openActor(profile, {
      "GET /management/acknowledgements": [{ target_type: "brief", target_id: brief.id }],
    });
    const history = await screen.findByRole("heading", { name: "Published briefs" });
    const link = within(history.closest<HTMLElement>(".panel")!).getByRole("link", { name: /Brief v1/ });
    expect(link).toHaveAttribute("href", `/briefs/${brief.id}`);
    expect(await within(link).findByText("acknowledged")).toBeInTheDocument();
    expect(link).toHaveTextContent(`${brief.published_by_name} · ${brief.report_count} reports`);
    expect(screen.getByRole("link", { name: /Read brief v1/ })).toHaveAttribute("href", `/briefs/${brief.id}`);
    expect(screen.getByText("Latest brief (v1)")).toBeInTheDocument();
  });

  it("marks a brief not acknowledged, and one whose reports moved since", async () => {
    openActor({
      ...profile,
      brief_versions: [{ ...brief, moved: [{ key: "BLUE1-T2", to: { id: "ta_k", name: "ALPHA KITTEN" } }] }],
    });
    expect(await screen.findByText("not acknowledged")).toBeInTheDocument();
    expect(screen.getByText(/Since moved: BLUE1-T2 now belongs to ALPHA KITTEN/)).toBeInTheDocument();
  });

  it("shows the working notes when no brief is published yet", async () => {
    openActor({ ...profile, brief_versions: [] }, {}, withLabels({ intel_cell: "CTIA cell" }));
    expect(await screen.findByText("Working notes from the CTIA cell")).toBeInTheDocument();
    expect(screen.getByText(profile.brief!.text)).toBeInTheDocument();
    expect(screen.getByText("Not yet published; may change.")).toBeInTheDocument();
    expect(screen.getByText("The CTIA cell has not published a brief on this actor yet.")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Read brief/ })).not.toBeInTheDocument();
  });

  it("shows a new, proposed actor with nothing reported or published yet", async () => {
    openActor({
      ...profile,
      kind: "unknown",
      curation: "proposed",
      attack_group_id: "G0042",
      aliases: [],
      description: "",
      brief_versions: [],
      brief: null,
      versions: [],
      summary: { ...profile.summary, first_seen: null, last_seen: null, workspaces: [], techniques: [] },
    });
    expect(await screen.findByText("Unidentified")).toBeInTheDocument();
    expect(screen.getByText("proposed by a team, not yet curated by the Fusion cell")).toBeInTheDocument();
    expect(screen.getByText("G0042")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Replay this actor's activity/ })).toBeDisabled();
    expect(screen.getByText("Nothing to replay yet")).toBeInTheDocument();
    expect(screen.getByText("No reports attributed to this actor have reached you yet.")).toBeInTheDocument();
    expect(screen.getByText("no dates yet")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Where" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "What it did" })).not.toBeInTheDocument();
    expect(screen.queryByText("Awaiting your decision")).not.toBeInTheDocument();
  });

  it("replays the accepted reports, or with those awaiting a decision, and closes", async () => {
    const user = userEvent.setup({ delay: null });
    const api = openActor(profile, { "GET /threat-actors/:id/replay": replay });
    await user.click(await screen.findByRole("button", { name: /Replay this actor's activity/ }));
    const overlay = screen.getByRole("dialog", { name: `Replay of ${profile.name}` });
    expect(await within(overlay).findByText(replay.enclaves[0]!.name)).toBeInTheDocument();
    await user.click(within(overlay).getByRole("tab", { name: "Include awaiting decision" }));
    await waitFor(() => expect(api.called(`GET /threat-actors/${profile.id}/replay`)).toHaveLength(2));
    const [accepted, pending] = api.called(`GET /threat-actors/${profile.id}/replay`);
    expect([accepted?.query.get("include_pending"), accepted?.query.get("view")]).toEqual([null, "management"]);
    expect(pending?.query.get("include_pending")).toBe("true");
    await user.click(within(overlay).getAllByRole("button", { name: "Close" })[0]!);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("says the replay could not load", async () => {
    const user = userEvent.setup({ delay: null });
    openActor(profile, { "GET /threat-actors/:id/replay": reply(500, { detail: "Internal Server Error" }) });
    await user.click(await screen.findByRole("button", { name: /Replay this actor's activity/ }));
    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the replay");
    expect(error).toHaveTextContent("Internal Server Error");
  });

  it.each([
    ["has nothing to replay", { actor: { id: profile.id, name: profile.name }, mode: "enclaves", enclaves: [] }],
    ["could not load", reply(500, { detail: "Internal Server Error" })],
    ["is still loading", () => new Promise(() => undefined)],
  ])("closes the replay on Escape while it %s (regression: only a playing replay heard Escape)", async (_s, answer) => {
    const user = userEvent.setup({ delay: null });
    openActor(profile, { "GET /threat-actors/:id/replay": answer });
    await user.click(await screen.findByRole("button", { name: /Replay this actor's activity/ }));
    expect(screen.getByRole("dialog", { name: `Replay of ${profile.name}` })).toBeInTheDocument();

    await user.keyboard("{Escape}");

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("loads the replay again on Try again", async () => {
    const user = userEvent.setup({ delay: null });
    const api = openActor(profile, { "GET /threat-actors/:id/replay": failOnce(replay) });
    await user.click(await screen.findByRole("button", { name: /Replay this actor's activity/ }));
    const overlay = screen.getByRole("dialog", { name: `Replay of ${profile.name}` });
    const error = await within(overlay).findByTestId("load-error");

    await user.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await within(overlay).findByText(replay.enclaves[0]!.name)).toBeInTheDocument();
    expect(api.called(`GET /threat-actors/${profile.id}/replay`)).toHaveLength(2);
  });

  it("loads the actor again on Try again", async () => {
    const user = userEvent.setup({ delay: null });
    const api = openActor(reply(500, { detail: "Internal Server Error" }));
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => expect(api.called(`GET /threat-actors/${profile.id}`)).toHaveLength(2));
  });
});

describe("Management threat actors list", () => {
  function openList(rows: unknown) {
    const api = mockApi({ "GET /threat-actors": rows });
    renderPage(<ActorsPage />, { me, path: "/actors" });
    return api;
  }

  it("lists named actors by reports before the default actor, each with its standing", async () => {
    openList(actors);
    const cards = await screen.findAllByRole("link");
    const names = [...actors].sort(
      (a, b) => Number(a.is_default) - Number(b.is_default) || b.counts!.reports - a.counts!.reports,
    );
    expect(cards.map((c) => c.getAttribute("href"))).toEqual(names.map((a) => `/actors/${a.id}`));
    const spider = cards.find((c) => c.textContent.includes("INVOICE SPIDER"))!;
    expect(spider).toHaveTextContent("1 awaiting decision");
    expect(spider).toHaveTextContent("4 accepted reports");
    expect(spider).toHaveTextContent("also known as Invoice-lure cluster");
    expect(cards.find((c) => c.textContent.includes("VPN sprayer"))).toHaveTextContent("proposed by a team");
  });

  it("orders actors with the same number of reports by name, and says when one has none", async () => {
    const quiet = { ...actors[1]!, id: "ta_quiet", name: "AARDVARK", counts: { reports: 0, accepted: 0, pending: 0 } };
    const unnamed = { ...quiet, id: "ta_zz", name: "ZEBRA", counts: undefined };
    openList([unnamed, quiet]);
    const cards = await screen.findAllByRole("link");
    expect(cards.map((c) => c.getAttribute("href"))).toEqual(["/actors/ta_quiet", "/actors/ta_zz"]);
    expect(cards[0]).toHaveTextContent("No reports yet");
    expect(cards[1]).toHaveTextContent("No reports yet");
  });

  it("says there are no threat actors yet", async () => {
    openList([]);
    expect(await screen.findByText("No threat actors yet")).toBeInTheDocument();
  });

  it("shows a load error with Try again", async () => {
    const user = userEvent.setup({ delay: null });
    const api = openList(reply(500, { detail: "Database unavailable" }));
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load the threat actors");
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(api.called("GET /threat-actors")).toHaveLength(2));
  });

  it("shows a spinner while the actors load", () => {
    openList([]);
    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });
});
