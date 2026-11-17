import { describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { failOnce, mockApi, nth, reply } from "../../test/render";
import { fmtTime } from "@shared/format";
import type { CopRelease } from "@shared/types";
import { LAYER_LABEL } from "./constants";
import { analyst, copRoutes, lead, release, releases, renderCop, workspaces } from "./copTestKit";

const pending = () => new Promise<never>(() => undefined);
const first = nth(releases, 0);
const [delivered, other] = [nth(first.delivered_to!, 0), nth(first.delivered_to!, 1)];
const mgmt = lead.org.labels.management;
const dialog = () => screen.getByRole("dialog");
const published = { ...release, id: "copr_new", number: first.number + 1 };

/** A second release: red infrastructure and actor TTPs, one team has not imported it. */
const second: CopRelease = {
  ...first,
  id: "copr_second",
  number: 2,
  title: "COP v1: red infrastructure",
  note: "",
  layers: ["red_infra", "actor_ttps"],
  counts: { systems: 18, subnets: 5, ttp_lines: 4 },
  delivered_to: [delivered, { ...other, imported_at: null }],
};
const mgmtOnly: CopRelease = { ...first, id: "copr_mgmt", number: 3, management_only: true, delivered_to: [] };

/** Open the releases tab and wait for it to settle. */
async function openReleases(routes: Record<string, unknown> = {}, me = lead) {
  const api = mockApi(copRoutes(routes));
  renderCop("/cop?tab=releases", me);
  await waitFor(() => expect(screen.queryByText("Loading…")).not.toBeInTheDocument());
  return api;
}

const rowOf = (r: CopRelease) => screen.getByText(`#${r.number}`).closest("tr")!;

describe("COP releases: the list", () => {
  it("shows Loading while the releases load", async () => {
    mockApi(copRoutes({ "GET /cop/releases": pending }));
    renderCop("/cop?tab=releases");

    expect(await screen.findByText("Loading…")).toBeInTheDocument();
  });

  it("shows a load error, not 'No releases yet', when the list fails (regression KD-25)", async () => {
    await openReleases({ "GET /cop/releases": reply(500, { detail: "Server error" }) });

    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the COP releases");
    expect(error).toHaveTextContent("Server error");
    expect(screen.queryByText("No releases yet")).not.toBeInTheDocument();
  });

  it("loads the releases again on Try again (regression KD-25)", async () => {
    const api = await openReleases({ "GET /cop/releases": failOnce(releases) });
    const error = await screen.findByTestId("load-error");

    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByText(`#${first.number}`)).toBeInTheDocument();
    expect(api.called("GET /cop/releases")).toHaveLength(2);
  });

  it("offers the Intel lead to release the COP when there is no release yet", async () => {
    await openReleases({ "GET /cop/releases": [] });

    expect(screen.getByText("No releases yet")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Release the COP" }));

    expect(within(dialog()).getByRole("heading", { name: "Release the COP" })).toBeInTheDocument();
  });

  it("tells an analyst that the lead releases the COP when there is no release yet", async () => {
    await openReleases({ "GET /cop/releases": [] }, analyst);

    expect(screen.getByText(`The ${analyst.org.labels.intel_cell} lead releases the COP.`)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Release the COP" })).not.toBeInTheDocument();
  });

  it("shows a release's title, note, TLP, layers, contents, deliveries and publication time", async () => {
    await openReleases();

    const row = rowOf(first);
    expect(row).toHaveTextContent(first.title);
    expect(row).toHaveTextContent(first.note);
    expect(row).toHaveTextContent(`TLP:${first.tlp}`);
    expect(row).toHaveTextContent(`${first.counts.systems} systems · ${first.counts.subnets} subnets`);
    expect(row).not.toHaveTextContent("TTP lines");
    expect(row).toHaveTextContent(`${delivered.name} imported`);
    expect(row).toHaveTextContent(fmtTime(first.published_at));
  });

  it("names short layers, counts TTP lines, and marks a team that has not imported", async () => {
    await openReleases({ "GET /cop/releases": [second, first] });

    const row = rowOf(second);
    expect(row).toHaveTextContent("red infra, actor TTPs");
    expect(row).toHaveTextContent(`· ${second.counts.ttp_lines} TTP lines`);
    expect(row).toHaveTextContent(`${other.name} not imported`);
  });

  it("marks a release made for Management only", async () => {
    await openReleases({ "GET /cop/releases": [mgmtOnly] });

    expect(rowOf(mgmtOnly)).toHaveTextContent(`${mgmt} only`);
  });
});

describe("COP releases: a release's details", () => {
  const openDetails = (r: CopRelease) => fireEvent.click(within(rowOf(r)).getByRole("button", { name: "Details" }));

  it("shows Loading while the release loads", async () => {
    await openReleases({ "GET /cop/releases/:id": pending });

    openDetails(first);

    expect(within(dialog()).getByRole("heading", { name: `Release #${first.number}: ${first.title}` })).toBeVisible();
    expect(within(dialog()).getByText("Loading…")).toBeInTheDocument();
  });

  it("shows why the release could not be loaded", async () => {
    await openReleases({ "GET /cop/releases/:id": reply(404, { detail: "Release not found" }) });

    openDetails(first);

    const error = await within(dialog()).findByTestId("load-error");
    expect(within(error).getByText("Could not load the release")).toBeInTheDocument();
    expect(within(error).getByText("Release not found")).toBeInTheDocument();
    expect(within(dialog()).queryByText("Loading…")).not.toBeInTheDocument();
  });

  it("loads the release again on Try again", async () => {
    const api = await openReleases({ "GET /cop/releases/:id": failOnce(release) });
    openDetails(first);
    const error = await within(dialog()).findByTestId("load-error");

    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await within(dialog()).findByText("Links and trusts")).toBeInTheDocument();
    expect(api.called(`GET /cop/releases/${first.id}`)).toHaveLength(2);
  });

  it("shows its counts, deliveries and its systems by band", async () => {
    const api = await openReleases();

    openDetails(first);

    const d = dialog();
    expect(await within(d).findByText("Links and trusts")).toBeInTheDocument();
    expect(api.called(`GET /cop/releases/${first.id}`)).toHaveLength(1);
    const stat = (label: string) => within(d).getByText(label).parentElement!;
    expect(stat("Systems")).toHaveTextContent(String(release.counts.systems));
    expect(stat("Subnets")).toHaveTextContent(String(release.counts.subnets));
    expect(stat("Actor TTP lines")).toHaveTextContent(String(release.counts.ttp_lines));
    expect(stat("Links and trusts")).toHaveTextContent(String(release.snapshot!.edges.length));
    expect(d).toHaveTextContent(`layers: ${release.layers.join(", ")}`);
    expect(d).toHaveTextContent(release.note);
    expect(d).toHaveTextContent(`${delivered.name} · imported ${fmtTime(delivered.imported_at)}`);
    const blue = release.snapshot!.nodes.filter((n) => n.band === "blue");
    expect(within(d).getByText(`blue space (${blue.length})`)).toBeInTheDocument();
    expect(within(d).queryByText(/red space/)).not.toBeInTheDocument();
    expect(within(d).getByText(nth(blue, 0).label)).toHaveAttribute("title", nth(blue, 0).role);
  });

  it("says when a team has not imported the release yet", async () => {
    await openReleases({ "GET /cop/releases": [second], "GET /cop/releases/:id": { ...release, ...second } });

    openDetails(second);

    expect(await within(dialog()).findByText("not imported yet")).toBeInTheDocument();
  });

  it("says no team received a Management-only release, and counts no links without a snapshot", async () => {
    const bare = { ...release, ...mgmtOnly, snapshot: undefined };
    await openReleases({ "GET /cop/releases": [mgmtOnly], "GET /cop/releases/:id": bare });

    openDetails(mgmtOnly);

    expect(await within(dialog()).findByText(`${mgmt} only; no team received it.`)).toBeInTheDocument();
    expect(within(dialog()).getByText("Links and trusts").parentElement).toHaveTextContent("0");
    expect(within(dialog()).queryByText(/space \(/)).not.toBeInTheDocument();
  });
});

describe("COP releases: publishing", () => {
  /** Open the release dialog from the page head, once the workspaces have loaded. */
  async function openDialog(routes: Record<string, unknown> = {}) {
    const api = mockApi(copRoutes({ "POST /intel/cop/releases": published, ...routes }));
    renderCop("/cop", lead);
    fireEvent.click(await screen.findByRole("button", { name: "New release" }));
    const d = dialog();
    await waitFor(() => expect(within(d).getByRole("checkbox", { name: nth(workspaces, 0).name })).toBeChecked());
    return { api, d };
  }
  const checkbox = (d: HTMLElement, name: string) => within(d).getByRole("checkbox", { name });
  const publish = (d: HTMLElement) => within(d).getByRole("button", { name: "Publish release" });

  it("publishes the baseline to every team at TLP:AMBER by default, then shows the releases", async () => {
    const { api, d } = await openDialog();

    fireEvent.click(publish(d));

    expect(await screen.findByText(`Release #${published.number} published`)).toBeInTheDocument();
    expect(api.called("POST /intel/cop/releases")[0]?.body).toEqual({
      title: null,
      note: "",
      tlp: "AMBER",
      layers: ["baseline"],
      workspace_ids: workspaces.map((w) => w.id),
      management_only: false,
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("tab", { name: "Releases" })).toHaveAttribute("aria-selected", "true"));
  });

  it("sends the trimmed title, note, TLP, layers and teams chosen", async () => {
    const { api, d } = await openDialog();
    fireEvent.change(within(d).getByPlaceholderText("COP vN (default)"), { target: { value: "  COP v2  " } });
    fireEvent.change(nth(within(d).getAllByRole("textbox"), 1), { target: { value: "Adds the C2 servers." } });
    fireEvent.change(within(d).getByRole("combobox", { name: "TLP" }), { target: { value: "AMBER+STRICT" } });
    fireEvent.click(checkbox(d, LAYER_LABEL.red_infra));
    fireEvent.click(checkbox(d, LAYER_LABEL.baseline));
    fireEvent.click(checkbox(d, nth(workspaces, 1).name));

    fireEvent.click(publish(d));

    await waitFor(() => expect(api.called("POST /intel/cop/releases")).toHaveLength(1));
    expect(api.called("POST /intel/cop/releases")[0]?.body).toEqual({
      title: "COP v2",
      note: "Adds the C2 servers.",
      tlp: "AMBER+STRICT",
      layers: ["red_infra"],
      workspace_ids: [nth(workspaces, 0).id],
      management_only: false,
    });
  });

  it("releases to Management only, without the teams", async () => {
    const { api, d } = await openDialog();

    fireEvent.click(checkbox(d, `${mgmt} only (no team receives it)`));

    expect(within(d).queryByRole("checkbox", { name: nth(workspaces, 0).name })).not.toBeInTheDocument();
    fireEvent.click(publish(d));
    await waitFor(() => expect(api.called("POST /intel/cop/releases")).toHaveLength(1));
    expect(api.called("POST /intel/cop/releases")[0]?.body).toMatchObject({
      workspace_ids: [],
      management_only: true,
    });
  });

  it("cannot publish without a layer", async () => {
    const { d } = await openDialog();

    fireEvent.click(checkbox(d, LAYER_LABEL.baseline));

    expect(publish(d)).toBeDisabled();
  });

  it("cannot publish to no team, and keeps every team unticked", async () => {
    const { d } = await openDialog();

    fireEvent.click(checkbox(d, nth(workspaces, 0).name));
    fireEvent.click(checkbox(d, nth(workspaces, 1).name));

    expect(publish(d)).toBeDisabled();
    expect(checkbox(d, nth(workspaces, 0).name)).not.toBeChecked();
    expect(checkbox(d, nth(workspaces, 1).name)).not.toBeChecked();
  });

  it.each([
    [409, { detail: "A release is already being published" }, "A release is already being published"],
    [422, { detail: [{ msg: "Title is too long" }] }, "Title is too long"],
  ])("keeps the dialog open and shows the message on a %s", async (status, body, message) => {
    const { d } = await openDialog({ "POST /intel/cop/releases": reply(status, body) });

    fireEvent.click(publish(d));

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(publish(d)).toBeEnabled();
  });

  it("shows a load error in place of the teams when they fail to load, and cannot publish to them", async () => {
    mockApi(copRoutes({ "GET /workspaces": reply(500, { detail: "Server error" }) }));
    renderCop("/cop", lead);
    fireEvent.click(await screen.findByRole("button", { name: "New release" }));

    const error = await within(dialog()).findByTestId("load-error");
    expect(error).toHaveTextContent(`Could not load the ${lead.org.labels.workspaces.toLowerCase()}`);
    expect(error).toHaveTextContent("Server error");
    expect(publish(dialog())).toBeDisabled();
  });

  it("loads the teams again on Try again, and ticks them all", async () => {
    const api = mockApi(copRoutes({ "GET /workspaces": failOnce(workspaces) }));
    renderCop("/cop", lead);
    fireEvent.click(await screen.findByRole("button", { name: "New release" }));
    const error = await within(dialog()).findByTestId("load-error");

    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    await waitFor(() => expect(checkbox(dialog(), nth(workspaces, 0).name)).toBeChecked());
    expect(api.called("GET /workspaces")).toHaveLength(2);
  });

  it("closes without publishing on Cancel", async () => {
    const { api, d } = await openDialog();

    fireEvent.click(within(d).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.called("POST /intel/cop/releases")).toEqual([]);
  });
});
