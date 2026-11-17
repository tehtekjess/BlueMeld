import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockApi, nth, renderPage, reply } from "../test/render";
import { CopPage } from "./CopPage";
import { FakeCanvas, me, withLabels } from "./managementTestKit";
import mapFixture from "../test/fixtures/api/intel-cop-map.json";
import releasesFixture from "../test/fixtures/api/intel-cop-releases.json";
import type { CopRelease, MapData, MapLine, Me } from "@shared/types";

vi.mock("@shared/map/NetworkCanvas", async () => ({ NetworkCanvas: (await import("./managementTestKit")).FakeCanvas }));

const map = mapFixture as unknown as MapData;
const releases = releasesFixture as unknown as CopRelease[];
const lines = map.lines ?? [];
const line = lines.find((l) => l.from && l.to)!;
const actor = line.actor!;
const labelOf = (id: string | null) => map.nodes.find((n) => n.id === id)!.label;

beforeEach(() => {
  FakeCanvas.instances.length = 0;
});

function open(routes: Record<string, unknown> = {}, who: Me = me) {
  const api = mockApi({ "GET /cop/map": map, "GET /cop/releases": releases, "GET /teams": [], ...routes });
  renderPage(<CopPage />, { me: who, path: "/cop" });
  return api;
}

/** The canvas the page drew the map on, once the map has loaded. */
async function canvas(): Promise<FakeCanvas> {
  await waitFor(() => expect(FakeCanvas.instances).toHaveLength(1));
  return nth(FakeCanvas.instances, 0);
}

describe("Management common operating picture", () => {
  it("draws the map with the actors' technique lines and says each team has its own network", async () => {
    open();
    const c = await canvas();
    await waitFor(() => expect(c.called("setData")).toEqual([[map]]));
    expect(c.called("setLines")[0]).toEqual([
      lines,
      { ttp: false, events: false, actor_ttps: true, actorFilter: null },
    ]);
    expect(c.called("fit")[0]).toEqual([null, false]);
    expect(screen.getByText(/Each blue team defends its own copy of the network/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: actor.name })).toHaveAttribute("aria-pressed", "false");
  });

  it("says when the teams share one network", async () => {
    open({ "GET /cop/map": { ...map, network_model: "shared_network" } });
    expect(await screen.findByText(/One shared network: every team works on the same systems/)).toBeInTheDocument();
  });

  it("shows one actor's lines and systems when the actor is chosen", async () => {
    const user = userEvent.setup({ delay: null });
    open();
    const c = await canvas();
    const picker = await screen.findByRole("combobox", { name: "Show one threat actor" });
    expect([...(picker as HTMLSelectElement).options].map((o) => o.text)).toEqual([
      "All threat actors",
      `${actor.name} (${lines.filter((l) => l.actor?.id === actor.id).length})`,
    ]);
    await user.selectOptions(picker, actor.id);
    expect(c.called("setLines").at(-1)?.[1]).toEqual(expect.objectContaining({ actorFilter: actor.id }));
    const highlighted = c.called("highlight").at(-1)?.[0] as Set<string>;
    expect([...highlighted].sort()).toEqual(
      [...new Set(lines.flatMap((l) => [l.from, l.to, ...(l.affected ?? [])]).filter(Boolean))].sort(),
    );
    expect(screen.getByRole("button", { name: actor.name })).toHaveAttribute("aria-pressed", "true");
  });

  it("toggles an actor from the legend", async () => {
    const user = userEvent.setup({ delay: null });
    open();
    const c = await canvas();
    const legend = await screen.findByRole("button", { name: actor.name });
    await user.click(legend);
    expect(screen.getByRole("combobox", { name: "Show one threat actor" })).toHaveValue(actor.id);
    await user.click(legend);
    expect(screen.getByRole("combobox", { name: "Show one threat actor" })).toHaveValue("");
    expect(c.called("highlight").at(-1)).toEqual([[]]);
  });

  it("shows the technique behind a clicked line, and closes it", async () => {
    const user = userEvent.setup({ delay: null });
    open();
    const c = await canvas();
    act(() => c.opts.onLineClick!(line, new MouseEvent("click")));
    const detail = screen.getByRole("dialog", { name: "Technique" });
    expect(detail).toHaveTextContent(`${line.attack_id} ${line.technique_name}`);
    expect(detail).toHaveTextContent("Lateral movement");
    expect(detail).toHaveTextContent(actor.name);
    expect(detail).toHaveTextContent(`${labelOf(line.from)} → ${labelOf(line.to)}`);
    expect(within(detail).getByText(/TLP/)).toHaveTextContent(line.tlp!);
    await user.click(within(detail).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog", { name: "Technique" })).not.toBeInTheDocument();
  });

  it("names unknown systems on a line, and the other systems it affected", async () => {
    open();
    const c = await canvas();
    const odd: MapLine = { ...line, from: null, to: "csys_gone", affected: [line.to!, "csys_gone"], tactic: null };
    act(() => c.opts.onLineClick!(odd, new MouseEvent("click")));
    expect(screen.getByRole("dialog", { name: "Technique" })).toHaveTextContent(
      `unknown system · also ${labelOf(line.to)}, unknown system`,
    );
    act(() => c.opts.onBackgroundClick!());
    expect(screen.queryByRole("dialog", { name: "Technique" })).not.toBeInTheDocument();
  });

  it("closes the technique when another actor is chosen", async () => {
    const user = userEvent.setup({ delay: null });
    open();
    const c = await canvas();
    act(() => c.opts.onLineClick!(line, new MouseEvent("click")));
    await user.selectOptions(screen.getByRole("combobox", { name: "Show one threat actor" }), actor.id);
    expect(screen.queryByRole("dialog", { name: "Technique" })).not.toBeInTheDocument();
  });

  it.each([
    { button: "Zoom in", method: "zoomBy", args: [1.3] },
    { button: "Zoom out", method: "zoomBy", args: [1 / 1.3] },
    { button: "Fit all", method: "fit", args: [null] },
  ])("$button moves the map", async ({ button, method, args }) => {
    const user = userEvent.setup({ delay: null });
    open();
    const c = await canvas();
    await user.click(screen.getByRole("button", { name: button }));
    expect(c.called(method).at(-1)).toEqual(args);
  });

  it("says the picture is empty until the Intel cell builds it", async () => {
    open({ "GET /cop/map": { ...map, nodes: [], lines: [] } }, withLabels({ intel_cell: "CTIA cell" }));
    expect(await screen.findByText("The common operating picture is empty")).toBeInTheDocument();
    expect(screen.getByText("The CTIA cell builds it from the teams' networks.")).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("shows a load error with Try again when the map fails to load", async () => {
    const user = userEvent.setup({ delay: null });
    const api = open({ "GET /cop/map": reply(500, { detail: "Database unavailable" }) });
    expect(await screen.findByText("The common operating picture is not available")).toBeInTheDocument();
    await user.click(screen.getAllByRole("button", { name: "Try again" })[0]!);
    await waitFor(() => expect(api.called("GET /cop/map")).toHaveLength(2));
  });

  it("shows a spinner while the map loads", () => {
    open();
    expect(screen.getAllByText("Loading…")).toHaveLength(2);
  });
});

describe("Management COP releases", () => {
  const release = releases[0]!;
  const releasesPanel = async () =>
    (await screen.findByRole("heading", { name: "Releases to the teams" })).closest("section")!;

  it("lists the releases sent to the teams, with their layers and size", async () => {
    open();
    const panel = await releasesPanel();
    expect(await within(panel).findByText(`#${release.number} ${release.title}`)).toBeInTheDocument();
    expect(within(panel).getByText(release.note)).toBeInTheDocument();
    expect(within(panel).getByText("Our network")).toBeInTheDocument();
    expect(within(panel).getByText(`${release.counts.systems} systems`)).toBeInTheDocument();
    expect(within(panel).getByText(String(releases.length))).toBeInTheDocument();
  });

  it("marks a release for Management only, and counts its technique lines", async () => {
    open(
      {
        "GET /cop/releases": [
          {
            ...release,
            management_only: true,
            layers: ["baseline", "actor_ttps", "custom_layer"],
            counts: { ...release.counts, ttp_lines: 3 },
          },
        ],
      },
      withLabels({ management: "Exercise control" }),
    );
    const panel = await releasesPanel();
    expect(await within(panel).findByText("for Exercise control only")).toBeInTheDocument();
    expect(within(panel).getByText("Attack techniques by actor")).toBeInTheDocument();
    expect(within(panel).getByText("custom_layer")).toBeInTheDocument();
    expect(within(panel).getByText(`${release.counts.systems} systems · 3 technique lines`)).toBeInTheDocument();
  });

  it("says when nothing has been released yet", async () => {
    open({ "GET /cop/releases": [] });
    expect(await screen.findByText("The Fusion cell has not released the picture yet.")).toBeInTheDocument();
  });

  it("shows a load error with Try again when the releases fail to load", async () => {
    const user = userEvent.setup({ delay: null });
    const api = open({ "GET /cop/releases": reply(500, { detail: "Database unavailable" }) });
    expect(await screen.findByText("Could not load the releases")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(api.called("GET /cop/releases")).toHaveLength(2));
  });
});

describe("Management common operating picture: refreshes", () => {
  it("regression: draws the map once a refresh brings systems to a picture that loaded empty", async () => {
    let current: MapData = { ...map, nodes: [], edges: [], lines: [] };
    mockApi({ "GET /cop/map": () => current, "GET /cop/releases": releases, "GET /teams": [] });
    const { client } = renderPage(<CopPage />, { me, path: "/cop" });
    expect(await screen.findByText("The common operating picture is empty")).toBeInTheDocument();

    current = map; // the Intel cell builds and releases the picture; a Management message refreshes it
    await act(() => client.invalidateQueries({ queryKey: ["mgmt"] }));

    const c = await canvas();
    await waitFor(() => expect(c.called("setData")).toEqual([[map]]));
  });

  it("regression: a refresh with one actor chosen does not move the camera", async () => {
    const user = userEvent.setup({ delay: null });
    let loads = 0;
    mockApi({
      // the second load brings a changed picture, as after a version is accepted
      "GET /cop/map": () => (++loads === 1 ? map : { ...map, lines: [...lines] }),
      "GET /cop/releases": releases,
      "GET /teams": [],
    });
    const { client } = renderPage(<CopPage />, { me, path: "/cop" });
    const c = await canvas();
    await user.selectOptions(await screen.findByRole("combobox", { name: "Show one threat actor" }), actor.id);
    const fits = c.called("fit").length;

    await act(() => client.invalidateQueries({ queryKey: ["mgmt"] }));
    await waitFor(() => expect(c.called("setData")).toHaveLength(2));

    expect(c.called("fit")).toHaveLength(fits);
  });

  it("regression: a failed refresh keeps the map it has", async () => {
    let fail = false;
    mockApi({
      "GET /cop/map": () => (fail ? reply(502, { detail: "Bad gateway" }) : map),
      "GET /cop/releases": releases,
      "GET /teams": [],
    });
    const { client } = renderPage(<CopPage />, { me, path: "/cop" });
    const c = await canvas();
    fail = true;

    await act(() => client.invalidateQueries({ queryKey: ["mgmt", "cop", "map"] }));

    expect(screen.queryByText("The common operating picture is not available")).not.toBeInTheDocument();
    expect(c.called("destroy")).toEqual([]);
  });
});
