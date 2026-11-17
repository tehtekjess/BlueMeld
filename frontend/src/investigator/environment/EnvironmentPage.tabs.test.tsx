import { describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { DEFAULT_LABELS, makeMe, nth, reply } from "../../test/render";
import hub from "../../test/fixtures/api/system-hub.json";
import recordedReleases from "../../test/fixtures/api/workspace-cop-releases.json";
import { proposalOf, recordedEnv, recordedSystems, renderEnvironment, upload, WS } from "./envTestKit";

const release = nth(recordedReleases, 0);
const ready = upload({ status: "proposal_ready", proposal: proposalOf() });
const tabNames = () => screen.getAllByRole("tab").map((t) => t.textContent);

describe("environment page", () => {
  it("shows a spinner while the environment loads", () => {
    renderEnvironment({ "GET /workspaces/:ws/environment": () => new Promise(() => undefined) });

    expect(screen.getByText("Loading…")).toBeInTheDocument();
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
  });

  it("loads the environment again from Try again", async () => {
    let answer: unknown = reply(503, { detail: "Try again shortly" });
    renderEnvironment({ "GET /workspaces/:ws/environment": () => answer });
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load the environment");
    answer = recordedEnv;

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("tablist")).toBeInTheDocument();
  });

  it("counts what each tab holds", async () => {
    renderEnvironment();

    await screen.findByRole("tablist");

    expect(tabNames()).toEqual([
      `Systems${recordedSystems.length}`,
      `Subnets${recordedEnv.subnets.length}`,
      `Services${recordedEnv.services.length}`,
      `Trusts${recordedEnv.trusts.length}`,
      `Baselines${recordedEnv.baselines.length}`,
      `Uploads${recordedEnv.uploads.length}`,
      `COP releases${recordedReleases.length}`,
    ]);
  });

  it("says how many COP releases wait to be imported instead of counting them all", async () => {
    const waiting = { ...release, id: "copr_waiting", number: 2, imported_at: null };
    renderEnvironment({ "GET /workspaces/:ws/cop/releases": [waiting, release] });

    expect(await screen.findByRole("tab", { name: "COP releases · 1 to import" })).toBeInTheDocument();
  });

  it("lists the COP releases in their tab", async () => {
    renderEnvironment();

    fireEvent.click(await screen.findByRole("tab", { name: /^COP releases/ }));

    expect(await screen.findByText(release.title)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Review" })).toBeInTheDocument();
  });

  it("opens a system in the panel from the systems tab", async () => {
    renderEnvironment();

    fireEvent.click(await screen.findByText(hub.label, { selector: "tbody b" }));

    expect(await screen.findByRole("dialog", { name: `System ${hub.label}` })).toBeInTheDocument();
  });

  it("opens the new-system form from Add system", async () => {
    renderEnvironment();

    fireEvent.click(await screen.findByRole("button", { name: "Add system" }));

    expect(await screen.findByRole("dialog", { name: "New system" })).toBeInTheDocument();
  });

  it("shows the systems the environment holds when the systems list fails to load", async () => {
    const { api } = renderEnvironment({ "GET /workspaces/:ws/systems": reply(500, { detail: "Index rebuilding" }) });

    await waitFor(() => expect(api.called(`GET /workspaces/${WS}/systems`)).toHaveLength(1));

    expect(await screen.findByText(nth(recordedEnv.systems, 0).label, { selector: "tbody b" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /^Systems/ })).toHaveTextContent(String(recordedEnv.systems.length));
  });

  it("shows a spinner in the systems tab while the systems list loads", async () => {
    renderEnvironment({ "GET /workspaces/:ws/systems": () => new Promise(() => undefined) });

    await screen.findByRole("tablist");

    expect(screen.getByText("Loading…")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("reviews an upload from the uploads tab and reloads the environment after the accept", async () => {
    const { api } = renderEnvironment({
      "GET /workspaces/:ws/environment": { ...recordedEnv, uploads: [ready] },
      "GET /environment/uploads/:id": ready,
      "POST /environment/uploads/:id/proposal/accept": { systems_created: 1, subnets: 1, links: 1 },
    });
    fireEvent.click(await screen.findByRole("tab", { name: /^Uploads/ }));
    fireEvent.click(screen.getByRole("button", { name: "Review" }));
    const dialog = await screen.findByRole("dialog");

    fireEvent.click(await within(dialog).findByRole("button", { name: "Accept 2 rows" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(api.called(`GET /workspaces/${WS}/environment`).length).toBeGreaterThan(1));
  });

  it.each<[string, string]>([
    ["Cell", "Nothing enters the cell map until you accept."],
    ["", "Nothing enters the workspace map until you accept."],
  ])("names the map a review fills with the organization's word for a workspace (%j)", async (word, text) => {
    renderEnvironment(
      {
        "GET /workspaces/:ws/environment": { ...recordedEnv, uploads: [ready] },
        "GET /environment/uploads/:id": ready,
      },
      makeMe({ org: { labels: { ...DEFAULT_LABELS, workspace: word } } }),
    );
    fireEvent.click(await screen.findByRole("tab", { name: /^Uploads/ }));

    fireEvent.click(screen.getByRole("button", { name: "Review" }));

    expect(await screen.findByText(text)).toBeInTheDocument();
  });
});
