import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { failOnce, nth, reply } from "../../test/render";
import {
  analyst,
  bodyOf,
  composerReady,
  draft,
  published,
  renderComposer,
  reports,
  workspaces,
} from "./bulletinTestKit";
import type { Bulletin } from "@shared/types";

const patchRoute = `PATCH /intel/bulletins/${draft.id}`;
const team1 = nth(workspaces, 0);
const team2 = nth(workspaces, 1);
const [report1, report2] = [nth(reports, 0), nth(reports, 1)];
/** The draft composed from one recorded report, as the server lists its sources. */
const sourced: Bulletin = {
  ...draft,
  sources: [
    {
      id: report1.id,
      key: report1.key,
      number: report1.number,
      title: report1.title,
      workspace_id: report1.workspace_id,
    },
  ],
};

async function saveAndReadBody(api: Parameters<typeof bodyOf>[0]) {
  await userEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(api.called(patchRoute)).toHaveLength(1));
  return bodyOf(api, patchRoute);
}

describe("Advisory release settings", () => {
  it("offers 'Not set' for the marking and falls back to GREEN when it is chosen", async () => {
    const { api } = renderComposer(draft);
    await composerReady(draft);
    const tlp = screen.getByRole("combobox", { name: "TLP" });

    expect(
      within(tlp)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Not set", "TLP:CLEAR", "TLP:GREEN", "TLP:AMBER", "TLP:AMBER+STRICT", "TLP:RED"]);
    await userEvent.selectOptions(tlp, "");

    expect(tlp).toHaveValue("GREEN");
    expect((await saveAndReadBody(api)).tlp).toBe("GREEN");
  });

  it("offers RED to an analyst cleared only for AMBER", async () => {
    const { api } = renderComposer(draft, { me: analyst });
    await composerReady(draft);

    await userEvent.selectOptions(screen.getByRole("combobox", { name: "TLP" }), "RED");

    expect((await saveAndReadBody(api)).tlp).toBe("RED");
  });

  it("releases to the teams picked once 'All blue teams' is off", async () => {
    const { api } = renderComposer(draft);
    await composerReady(draft);

    await userEvent.click(screen.getByRole("checkbox", { name: /All blue teams/ }));
    await userEvent.click(screen.getByRole("checkbox", { name: team1.name }));
    await userEvent.click(screen.getByRole("checkbox", { name: team2.name }));
    await userEvent.click(screen.getByRole("checkbox", { name: team1.name }));

    const body = await saveAndReadBody(api);
    expect(body.all_workspaces).toBe(false);
    expect(body.workspace_ids).toEqual([team2.id]);
  });

  it("shows a load error, not an empty list of teams, when the teams fail to load", async () => {
    renderComposer(draft, { routes: { "GET /workspaces": reply(500, { detail: "Server error" }) } });
    await composerReady(draft);

    await userEvent.click(screen.getByRole("checkbox", { name: /All blue teams/ }));

    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the blue teams");
    expect(error).toHaveTextContent("Server error");
    expect(screen.queryByRole("checkbox", { name: team1.name })).not.toBeInTheDocument();
  });

  it("loads the teams to release to again on Try again", async () => {
    // A new advisory: on a saved one, the panels that mount once it loads would ask for the teams again.
    const { api } = renderComposer(null, { routes: { "GET /workspaces": failOnce(workspaces) } });
    await userEvent.click(screen.getByRole("checkbox", { name: /All blue teams/ }));
    const error = await screen.findByTestId("load-error");

    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("checkbox", { name: team1.name })).toBeInTheDocument();
    expect(api.called("GET /workspaces")).toHaveLength(2);
  });

  it("lists no team checkboxes while the advisory goes to every team", async () => {
    renderComposer(draft);
    await composerReady(draft);

    expect(screen.queryByRole("checkbox", { name: team1.name })).not.toBeInTheDocument();
  });

  it("lets the lead name the source, with a warning and a note", async () => {
    const { api } = renderComposer(draft);
    await composerReady(draft);
    expect(screen.getByText("Off: the source is never named.")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("checkbox", { name: /Name the source/ }));
    expect(screen.getByText(/Recipients will see the source note below\./)).toBeInTheDocument();
    await userEvent.click(screen.getByPlaceholderText("e.g. Reported by Blue team 1"));
    await userEvent.paste(`Reported by ${team1.name}`);

    const body = await saveAndReadBody(api);
    expect(body.name_source).toBe(true);
    expect(body.source_note).toBe(`Reported by ${team1.name}`);
  });

  it("does not let an analyst name the source", async () => {
    renderComposer(draft, { me: analyst });
    await composerReady(draft);

    expect(screen.getByRole("checkbox", { name: /Name the source/ })).toBeDisabled();
    expect(screen.getByText("Only the Fusion cell lead can name the source.")).toBeInTheDocument();
  });

  it("shows the release settings of a published advisory read-only", async () => {
    renderComposer({
      ...published,
      all_workspaces: false,
      workspace_ids: [team1.id],
      name_source: true,
      source_note: "From BLUE1",
    });
    await composerReady(published);

    expect(screen.getByRole("combobox", { name: "TLP" })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: team1.name })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: team1.name })).toBeDisabled();
    expect(screen.getByDisplayValue("From BLUE1")).toBeDisabled();
  });
});

describe("Advisory sources", () => {
  it("lists the reports the draft was composed from, with their team", async () => {
    renderComposer(sourced);
    await composerReady(sourced);

    const link = screen.getByRole("link", { name: report1.title });

    expect(link).toHaveAttribute("href", `/t/${report1.id}`);
    expect(link.parentElement).toHaveTextContent(`${report1.key}${report1.title}· ${team1.name}`);
  });

  it("picks more source reports from those past submission and saves them", async () => {
    const { api } = renderComposer(sourced);
    await composerReady(sourced);

    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Source TTP reports" })).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("checkbox", { name: new RegExp(report2.title) }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Use 2 reports" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: report2.title })).toBeInTheDocument();
    expect((await saveAndReadBody(api)).source_ttp_report_ids).toEqual([report1.id, report2.id]);
    expect(api.called("GET /intel/ttp-reports").map((c) => c.query.get("status"))).toContain(
      "accepted,with_management,external_review,intel_review,submitted",
    );
  });

  it("keeps the sources when the picker is cancelled", async () => {
    renderComposer(sourced);
    await composerReady(sourced);

    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    const dialog = screen.getByRole("dialog");
    await userEvent.click(within(dialog).getByRole("checkbox", { name: new RegExp(report1.title) }));
    expect(within(dialog).getByRole("button", { name: "Use 0 reports" })).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.getByRole("link", { name: report1.title })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save draft" })).toBeDisabled();
  });

  it("says when there are no reports to pick from", async () => {
    renderComposer(draft, { routes: { "GET /intel/ttp-reports": [] } });
    await composerReady(draft);

    await userEvent.click(screen.getByRole("button", { name: "Edit" }));

    expect(await within(screen.getByRole("dialog")).findByText("No TTP reports here yet")).toBeInTheDocument();
  });

  it("shows a load error instead of 'No TTP reports here yet' when the source reports fail to load (regression KD-23)", async () => {
    renderComposer(draft, { routes: { "GET /intel/ttp-reports": reply(500, { detail: "Database unavailable" }) } });
    await composerReady(draft);

    await userEvent.click(screen.getByRole("button", { name: "Edit" }));

    const dialog = screen.getByRole("dialog");
    expect(await within(dialog).findByTestId("load-error")).toHaveTextContent("Database unavailable");
    expect(within(dialog).queryByText("No TTP reports here yet")).not.toBeInTheDocument();
  });

  it("loads the source reports again on Try again (regression KD-23)", async () => {
    const { api } = renderComposer(draft, { routes: { "GET /intel/ttp-reports": failOnce(reports) } });
    await composerReady(draft);
    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    const dialog = screen.getByRole("dialog");
    const error = await within(dialog).findByTestId("load-error");

    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await within(dialog).findByRole("checkbox", { name: new RegExp(report1.title) })).toBeInTheDocument();
    expect(api.called("GET /intel/ttp-reports")).toHaveLength(2);
  });

  it("names a source the draft's own list does not have from the loaded reports", async () => {
    const unnamed: Bulletin = { ...draft, sources: [] };
    renderComposer(unnamed);
    await composerReady(unnamed);

    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    await userEvent.click(
      within(screen.getByRole("dialog")).getByRole("checkbox", { name: new RegExp(report2.title) }),
    );
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Use 1 report" }));

    expect(screen.getByRole("link", { name: report2.title })).toHaveAttribute("href", `/t/${report2.id}`);
  });

  it("shows a source by its id when no report names it", async () => {
    const gone = { id: `${report1.id}_gone`, number: 9, title: "", workspace_id: team1.id };
    const orphan: Bulletin = { ...draft, sources: [gone] };
    renderComposer(orphan, { routes: { "GET /intel/ttp-reports": [] } });
    await composerReady(orphan);

    expect(screen.getByRole("link", { name: gone.id })).toHaveAttribute("href", `/t/${gone.id}`);
  });
});
