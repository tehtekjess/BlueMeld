import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockApi, renderPage, reply } from "../test/render";
import { Actors } from "./Actors";
import { findToast } from "./intelTestKit";
import {
  analyst,
  catalog,
  curatedActor,
  lead,
  proposedActor,
  rx,
  unknownActor,
  workspaces,
} from "./actors/actorTestKit";
import type { Me, ThreatActor } from "@shared/types";

const proposer = workspaces.find((w) => w.id === proposedActor.proposed_workspace_id)!;
/** The actor POST /threat-actors returns: a new curated actor built on the recorded one. */
const created: ThreatActor = { ...curatedActor, id: "ta_new", name: "GHOST FINCH", aliases: [] };

function renderCatalog(routes: Record<string, unknown> = {}, opts: { me?: Me; url?: string } = {}) {
  const api = mockApi({ "GET /threat-actors": catalog, "GET /workspaces": workspaces, ...routes });
  renderPage(<Actors />, { me: opts.me ?? lead, path: "/actors", url: opts.url ?? "/actors" });
  return api;
}

/** The catalog row that holds `a`'s badge. */
async function rowOf(a: ThreatActor): Promise<HTMLElement> {
  const badge = await screen.findByRole("button", { name: rx(a.name) });
  return badge.closest("tr")!;
}

describe("Threat actor catalog: states", () => {
  it("shows a spinner while the catalog loads", () => {
    renderCatalog({ "GET /threat-actors": () => new Promise(() => undefined) });

    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("shows a load error with Try again, and the catalog once the retry succeeds", async () => {
    let failing = true;
    const api = renderCatalog({
      "GET /threat-actors": () => (failing ? reply(500, { detail: "Database unavailable" }) : catalog),
    });

    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the threat actors");
    expect(error).toHaveTextContent("Database unavailable");
    failing = false;
    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("button", { name: rx(curatedActor.name) })).toBeInTheDocument();
    expect(api.called("GET /threat-actors")).toHaveLength(2);
  });

  it("says no actor matches when the catalog is empty", async () => {
    renderCatalog({ "GET /threat-actors": [] });

    expect(await screen.findByText("No actors match")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "All (0)" })).toBeInTheDocument();
  });
});

describe("Threat actor catalog: rows and filters", () => {
  it("counts every actor, the curated ones and the proposals in the segments", async () => {
    renderCatalog();

    expect(await screen.findByRole("tab", { name: `All (${catalog.length})` })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("tab", { name: "Catalog (2)" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Proposed (1)" })).toBeInTheDocument();
  });

  it("marks the default actor as default and offers no Merge or Curate on it", async () => {
    renderCatalog();

    const row = await rowOf(unknownActor);

    expect(within(row).getByText("default")).toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: /Merge/ })).not.toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: /Curate/ })).not.toBeInTheDocument();
  });

  it("shows a curated actor's aliases, kind and report counts", async () => {
    renderCatalog();

    const row = await rowOf(curatedActor);

    expect(within(row).getByText(`aka ${curatedActor.aliases.join(", ")}`)).toBeInTheDocument();
    expect(within(row).getByText(curatedActor.kind)).toBeInTheDocument();
    const cells = within(row).getAllByRole("cell");
    expect(cells.slice(2, 5).map((c) => c.textContent)).toEqual(
      [curatedActor.counts!.reports, curatedActor.counts!.accepted, curatedActor.counts!.pending].map(String),
    );
    expect(within(row).getByRole("button", { name: /Merge/ })).toBeInTheDocument();
  });

  it("names the team that proposed a proposal and offers to curate it", async () => {
    renderCatalog();

    const row = await rowOf(proposedActor);

    expect(await within(row).findByText(`proposed by ${proposer.name}`)).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: /Curate/ })).toHaveAttribute(
      "title",
      "Accept the proposal into the catalog; every team can then attribute to it",
    );
  });

  it("says 'a team' when the proposing workspace is unknown", async () => {
    renderCatalog({ "GET /workspaces": [] });

    const row = await rowOf(proposedActor);

    expect(within(row).getByText("proposed by a team")).toBeInTheDocument();
  });

  it("shows only the proposals on the Proposed segment", async () => {
    renderCatalog();
    await rowOf(curatedActor);

    await userEvent.click(screen.getByRole("tab", { name: "Proposed (1)" }));

    expect(screen.getByRole("button", { name: rx(proposedActor.name) })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: rx(curatedActor.name) })).not.toBeInTheDocument();
  });

  it("shows only curated actors when the URL asks for the catalog", async () => {
    renderCatalog({}, { url: "/actors?show=curated" });

    expect(await screen.findByRole("button", { name: rx(curatedActor.name) })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: rx(proposedActor.name) })).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Catalog (2)" })).toHaveAttribute("aria-selected", "true");
  });

  it("matches no actor for an unknown segment in the URL", async () => {
    renderCatalog({}, { url: "/actors?show=merged" });

    expect(await screen.findByText("No actors match")).toBeInTheDocument();
  });

  it.each([
    ["an alias", curatedActor.aliases[0]!.toUpperCase()],
    ["part of the name", curatedActor.name.slice(0, 7).toLowerCase()],
  ])("finds an actor by %s, ignoring case", async (_what, text) => {
    renderCatalog();
    await rowOf(curatedActor);

    await userEvent.type(screen.getByRole("textbox", { name: "Name, alias, ATT&CK group" }), text);

    expect(screen.getByRole("button", { name: rx(curatedActor.name) })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: rx(unknownActor.name) })).not.toBeInTheDocument();
  });

  it("finds an actor by its ATT&CK group", async () => {
    const grouped = { ...curatedActor, attack_group_id: "G0016" };
    renderCatalog({ "GET /threat-actors": [unknownActor, grouped] });
    await rowOf(grouped);

    await userEvent.type(screen.getByRole("textbox", { name: "Name, alias, ATT&CK group" }), "g0016");

    expect(within(await rowOf(grouped)).getByText("G0016")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: rx(unknownActor.name) })).not.toBeInTheDocument();
  });

  it("says no actor matches a search that finds nothing", async () => {
    renderCatalog();
    await rowOf(curatedActor);

    await userEvent.type(screen.getByRole("textbox", { name: "Name, alias, ATT&CK group" }), "zzz");

    expect(screen.getByText("No actors match")).toBeInTheDocument();
  });

  it("opens an actor's page from its badge", async () => {
    renderCatalog();

    await userEvent.click(await screen.findByRole("button", { name: rx(curatedActor.name) }));

    expect(screen.getByTestId("navigated-away")).toBeInTheDocument();
  });
});

describe("Threat actor catalog: curate", () => {
  it("curates a proposal, says so, and reloads the catalog", async () => {
    const api = renderCatalog({ "PATCH /threat-actors/:id": { ...proposedActor, curation: "curated" } });

    await userEvent.click(within(await rowOf(proposedActor)).getByRole("button", { name: /Curate/ }));

    expect(await findToast(`${proposedActor.name} is now in the catalog`)).toBeInTheDocument();
    expect(api.called(`PATCH /threat-actors/${proposedActor.id}`)[0]?.body).toEqual({ curation: "curated" });
    await waitFor(() => expect(api.called("GET /threat-actors")).toHaveLength(2));
  });

  it("lets an analyst curate as well as the lead", async () => {
    const api = renderCatalog(
      { "PATCH /threat-actors/:id": { ...proposedActor, curation: "curated" } },
      { me: analyst },
    );

    await userEvent.click(within(await rowOf(proposedActor)).getByRole("button", { name: /Curate/ }));

    await waitFor(() => expect(api.called("GET /threat-actors")).toHaveLength(2));
    expect(api.called(`PATCH /threat-actors/${proposedActor.id}`)).toHaveLength(1);
  });

  it("shows why curating failed and leaves the proposal as it was", async () => {
    const api = renderCatalog({ "PATCH /threat-actors/:id": reply(403, { detail: "Only the Intel cell curates" }) });
    const row = await rowOf(proposedActor);

    await userEvent.click(within(row).getByRole("button", { name: /Curate/ }));

    expect(await findToast("Only the Intel cell curates")).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: /Curate/ })).toBeEnabled();
    expect(api.called("GET /threat-actors")).toHaveLength(1);
  });
});

describe("Threat actor catalog: new actor", () => {
  async function openNewActor() {
    await rowOf(curatedActor);
    await userEvent.click(screen.getByRole("button", { name: "New actor" }));
    return screen.getByRole("dialog");
  }

  it("adds an actor to the catalog and opens its page", async () => {
    const api = renderCatalog({ "POST /threat-actors": created });
    const dialog = await openNewActor();
    const [name, aliases, group] = within(dialog).getAllByRole("textbox");

    await userEvent.type(name!, "  GHOST FINCH ");
    await userEvent.selectOptions(within(dialog).getByRole("combobox"), "named");
    await userEvent.click(aliases!);
    await userEvent.paste("Finch, , Ghost team ");
    await userEvent.type(group!, " G0099 ");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add to catalog" }));

    expect(await screen.findByTestId("navigated-away")).toBeInTheDocument();
    expect(api.called("POST /threat-actors")[0]?.body).toEqual({
      name: "GHOST FINCH",
      kind: "named",
      aliases: ["Finch", "Ghost team"],
      attack_group_id: "G0099",
      description: "",
    });
    expect(await findToast("GHOST FINCH added to the catalog")).toBeInTheDocument();
  });

  it("starts a new actor as an activity cluster with the name focused", async () => {
    renderCatalog();

    const dialog = await openNewActor();

    expect(within(dialog).getByRole("heading", { name: "New threat actor" })).toBeInTheDocument();
    expect(within(dialog).getByRole("combobox")).toHaveValue("cluster");
    expect(nthBox(dialog, 0)).toHaveFocus();
  });

  it("needs a name that is not blank to add an actor", async () => {
    renderCatalog();
    const dialog = await openNewActor();
    const add = within(dialog).getByRole("button", { name: "Add to catalog" });
    expect(add).toBeDisabled();

    await userEvent.type(nthBox(dialog, 0), "   ");
    expect(add).toBeDisabled();

    await userEvent.type(nthBox(dialog, 0), "G");
    expect(add).toBeEnabled();
  });

  it("points to the existing actor when the name is taken, and keeps the dialog open", async () => {
    const api = renderCatalog({
      "POST /threat-actors": reply(409, {
        detail: { message: `${curatedActor.name} already exists`, actor_id: curatedActor.id },
      }),
    });
    const dialog = await openNewActor();

    await userEvent.click(nthBox(dialog, 0));
    await userEvent.paste(curatedActor.name.toLowerCase());
    await userEvent.click(within(dialog).getByRole("button", { name: "Add to catalog" }));

    expect(
      await findToast(`${curatedActor.name} already exists. Open it instead of creating a duplicate.`),
    ).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(api.called("POST /threat-actors")).toHaveLength(1);
    expect(screen.queryByTestId("navigated-away")).not.toBeInTheDocument();
  });

  it("shows a validation error as it is and keeps the dialog open", async () => {
    renderCatalog({
      "POST /threat-actors": reply(422, { detail: [{ loc: ["body", "kind"], msg: "Unknown actor kind" }] }),
    });
    const dialog = await openNewActor();

    await userEvent.type(nthBox(dialog, 0), "GHOST FINCH");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add to catalog" }));

    expect(await findToast("Unknown actor kind")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("closes without saving on Cancel", async () => {
    const api = renderCatalog();
    const dialog = await openNewActor();

    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.called("POST /threat-actors")).toHaveLength(0);
  });
});

describe("Threat actor catalog: merge", () => {
  it("folds a team proposal into a catalog actor and opens the survivor", async () => {
    const api = renderCatalog({ "POST /threat-actors/:id/merge": curatedActor });

    await userEvent.click(within(await rowOf(proposedActor)).getByRole("button", { name: /Merge/ }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/Fold this team proposal into an actor already in the catalog\./)).toBeVisible();
    await userEvent.selectOptions(within(dialog).getByRole("combobox", { name: "Merge into" }), curatedActor.id);
    await userEvent.click(within(dialog).getByRole("button", { name: "Merge" }));

    expect(await screen.findByTestId("navigated-away")).toBeInTheDocument();
    expect(api.called(`POST /threat-actors/${proposedActor.id}/merge`)[0]?.body).toEqual({ into_id: curatedActor.id });
    expect(await findToast(`${proposedActor.name} merged into ${curatedActor.name}`)).toBeInTheDocument();
  });

  it("names the actor picker by its field's label (regression: the label was not tied to the picker)", async () => {
    renderCatalog();

    await userEvent.click(within(await rowOf(curatedActor)).getByRole("button", { name: /Merge/ }));

    expect(within(screen.getByRole("dialog")).getByLabelText("Merge into")).toHaveAccessibleName("Merge into");
  });

  it("offers every other actor, proposals included, and merges only once one is chosen", async () => {
    renderCatalog();

    await userEvent.click(within(await rowOf(curatedActor)).getByRole("button", { name: /Merge/ }));
    const dialog = screen.getByRole("dialog");
    const options = within(within(dialog).getByRole("combobox", { name: "Merge into" })).getAllByRole("option");

    expect(within(dialog).getByRole("heading", { name: `Merge ${curatedActor.name}` })).toBeInTheDocument();
    expect(within(dialog).getByText(/Fold this duplicate into another actor\./)).toBeInTheDocument();
    expect(options.map((o) => o.textContent)).toEqual([
      "Choose an actor…",
      unknownActor.name,
      `${proposedActor.name} (proposed)`,
    ]);
    expect(within(dialog).getByRole("button", { name: "Merge" })).toBeDisabled();
  });

  it.each([
    [409, "The default actor cannot be merged away"],
    [422, "Pick the actor to merge into"],
  ])("keeps the dialog open and shows the message when the merge is refused (%i)", async (status, detail) => {
    renderCatalog({ "POST /threat-actors/:id/merge": reply(status, { detail }) });

    await userEvent.click(within(await rowOf(curatedActor)).getByRole("button", { name: /Merge/ }));
    const dialog = screen.getByRole("dialog");
    await userEvent.selectOptions(within(dialog).getByRole("combobox", { name: "Merge into" }), unknownActor.id);
    await userEvent.click(within(dialog).getByRole("button", { name: "Merge" }));

    expect(await findToast(detail)).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByTestId("navigated-away")).not.toBeInTheDocument();
  });
});

function nthBox(dialog: HTMLElement, index: number): HTMLElement {
  return within(dialog).getAllByRole("textbox")[index]!;
}
