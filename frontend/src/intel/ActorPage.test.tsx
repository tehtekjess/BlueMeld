import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link } from "react-router-dom";
import { failOnce, mockApi, nth, renderPage, reply } from "../test/render";
import { ActorPage } from "./ActorPage";
import { ik } from "./keys";
import { findToast } from "./intelTestKit";
import {
  analyst,
  catalog,
  curatedActor,
  lead,
  openTab,
  profile,
  proposedActor,
  proposedProfile,
  renderActorPage,
  rx,
  unknownProfile,
  workspaces,
} from "./actors/actorTestKit";
import actorReplay from "../test/fixtures/api/intel-actor-replay.json";
import type { ActorProfile, ActorReplay, ReattributeResult, TTPReportRow } from "@shared/types";

const replay = actorReplay as unknown as ActorReplay;
const reports = profile.ttp_reports!;
const firstReport = nth(reports, 0);
const lastReport = nth(reports, -1);
const blueTeam = nth(workspaces, 0);
/** The recorded actor with its last report withdrawn. */
const withWithdrawn: ActorProfile = {
  ...profile,
  ttp_reports: reports.map((t) => (t.id === lastReport.id ? { ...t, status: "withdrawn" as const } : t)),
};

/** The stat tile labelled `label`, read as "<number><label>". */
function tile(label: string): string {
  return screen.getByText(label, { selector: ".l" }).parentElement!.textContent;
}

describe("Actor page: states", () => {
  it("shows a spinner while the actor loads", () => {
    renderActorPage(profile, { routes: { "GET /threat-actors/:id": () => new Promise(() => undefined) } });

    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("says the actor was not found, with the reason, when the API refuses it", async () => {
    renderActorPage(profile, {
      routes: { "GET /threat-actors/:id": reply(404, { detail: "Threat actor not found" }) },
    });

    expect(await screen.findByText("Actor not found")).toBeInTheDocument();
    expect(screen.getByText("Threat actor not found")).toBeInTheDocument();
  });

  it("shows a load error, not 'Actor not found', when the actor fails for another reason", async () => {
    renderActorPage(profile, { routes: { "GET /threat-actors/:id": reply(500, { detail: "Database unavailable" }) } });

    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load this actor");
    expect(error).toHaveTextContent("Database unavailable");
    expect(screen.queryByText("Actor not found")).not.toBeInTheDocument();
  });

  it("loads the actor again on Try again", async () => {
    const { api } = renderActorPage(profile, { routes: { "GET /threat-actors/:id": failOnce(profile) } });
    const error = await screen.findByTestId("load-error");

    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("heading", { name: rx(profile.name) })).toBeInTheDocument();
    expect(api.called(`GET /threat-actors/${profile.id}`)).toHaveLength(2);
  });

  it("shows the surviving actor, and acts on it, when the URL names an actor merged into it", async () => {
    const mergedId = proposedActor.id;
    const { api } = renderActorPage(profile, { id: mergedId, routes: { "PATCH /threat-actors/:id": curatedActor } });

    expect(await screen.findByRole("heading", { name: rx(profile.name) })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(api.called(`PATCH /threat-actors/${profile.id}`)).toHaveLength(1));
    expect(api.called(`GET /threat-actors/${mergedId}`).length).toBeGreaterThan(0);
    expect(api.called(`PATCH /threat-actors/${mergedId}`)).toHaveLength(0);
  });
});

describe("Actor page: header and stats", () => {
  it("describes a curated cluster: kind, aliases, description and counts", async () => {
    renderActorPage(profile);

    expect(await screen.findByRole("heading", { name: rx(profile.name) })).toBeInTheDocument();
    expect(screen.getByText("Activity cluster")).toBeInTheDocument();
    expect(screen.getByText(`· aka ${profile.aliases.join(", ")}`)).toBeInTheDocument();
    expect(screen.getByText(profile.description)).toBeInTheDocument();
    expect(tile("TTP reports")).toBe(`${profile.counts!.reports}TTP reports`);
    expect(tile("Accepted")).toBe(`${profile.counts!.accepted}Accepted`);
    expect(tile(`With ${lead.org.labels.management}`)).toBe(`${profile.counts!.pending}With Management`);
    expect(tile("Blue systems touched")).toBe(`${profile.summary.blue_systems}Blue systems touched`);
    expect(screen.getByRole("button", { name: /Merge/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Curate/ })).not.toBeInTheDocument();
  });

  it("names a known group's ATT&CK ID", async () => {
    renderActorPage({ ...profile, kind: "named", attack_group_id: "G0016" });

    expect(await screen.findByText("Named actor")).toBeInTheDocument();
    expect(screen.getByText("· G0016")).toBeInTheDocument();
  });

  it("shows zero counts when the API sends none", async () => {
    renderActorPage({ ...profile, counts: undefined });

    await screen.findByRole("heading", { name: rx(profile.name) });

    expect(tile("TTP reports")).toBe("0TTP reports");
    expect(tile("Accepted")).toBe("0Accepted");
  });

  it("describes the default actor and offers no Merge on it", async () => {
    renderActorPage(unknownProfile);

    expect(await screen.findByText("Default actor for unattributed activity")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Merge/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit" })).toBeInTheDocument();
  });

  it("marks a team proposal with its team and curates it from the header", async () => {
    const { api } = renderActorPage(proposedProfile, {
      routes: { "PATCH /threat-actors/:id": { ...proposedActor, curation: "curated" } },
    });

    expect(await screen.findByText(`proposed by ${blueTeam.name}`)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Curate/ }));

    await waitFor(() =>
      expect(api.called(`PATCH /threat-actors/${proposedActor.id}`)[0]?.body).toEqual({ curation: "curated" }),
    );
    await waitFor(() => expect(api.called(`GET /threat-actors/${proposedActor.id}`)).toHaveLength(2));
  });
});

describe("Actor page: edit and merge", () => {
  it("renames an actor and saves its aliases and group", async () => {
    const { api } = renderActorPage(profile, { routes: { "PATCH /threat-actors/:id": curatedActor } });
    await userEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const dialog = screen.getByRole("dialog");
    const [name, aliases, group] = within(dialog).getAllByRole("textbox");

    expect(within(dialog).getByRole("heading", { name: `Edit ${profile.name}` })).toBeInTheDocument();
    expect(name).toHaveValue(profile.name);
    expect(aliases).toHaveValue(profile.aliases.join(", "));
    await userEvent.clear(name!);
    await userEvent.click(name!);
    await userEvent.paste("INVOICE SPIDER (finance)");
    await userEvent.type(aliases!, ", Lure crew");
    await userEvent.type(group!, "G0123");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(await findToast("Actor updated")).toBeInTheDocument();
    expect(api.called(`PATCH /threat-actors/${profile.id}`)[0]?.body).toEqual({
      name: "INVOICE SPIDER (finance)",
      kind: profile.kind,
      aliases: [...profile.aliases, "Lure crew"],
      attack_group_id: "G0123",
      description: profile.description,
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps the dialog open when the new name belongs to another actor", async () => {
    renderActorPage(profile, {
      routes: {
        "PATCH /threat-actors/:id": reply(409, {
          detail: { message: `${proposedActor.name} already exists`, actor_id: proposedActor.id },
        }),
      },
    });
    await userEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const name = nth(within(screen.getByRole("dialog")).getAllByRole("textbox"), 0);

    await userEvent.clear(name);
    await userEvent.click(name);
    await userEvent.paste(proposedActor.name);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await findToast(`${proposedActor.name} already exists. Open it instead of creating a duplicate.`),
    ).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("keeps the default actor's name and kind, and sends neither when it is edited", async () => {
    const { api } = renderActorPage(unknownProfile, { routes: { "PATCH /threat-actors/:id": unknownProfile } });
    await userEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const dialog = screen.getByRole("dialog");
    const [name, kind] = within(dialog).getAllByRole("textbox");

    expect(name).toBeDisabled();
    expect(within(dialog).getByText("The default actor keeps its name.")).toBeInTheDocument();
    expect(kind).toHaveValue("unknown (default)");
    expect(kind).toBeDisabled();
    await userEvent.click(nth(within(dialog).getAllByRole("textbox"), -1));
    await userEvent.paste("Anything we cannot attribute yet");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(api.called(`PATCH /threat-actors/${unknownProfile.id}`)[0]?.body).toEqual({
        aliases: [],
        attack_group_id: null,
        description: "Anything we cannot attribute yet",
      }),
    );
  });

  it("merges the actor from its page and opens the survivor", async () => {
    const { api } = renderActorPage(proposedProfile, {
      routes: {
        "GET /threat-actors/:id": (_c: unknown, p: Record<string, string>) =>
          p.id === curatedActor.id ? profile : proposedProfile,
        "POST /threat-actors/:id/merge": curatedActor,
      },
    });
    await userEvent.click(await screen.findByRole("button", { name: /Merge/ }));
    const dialog = screen.getByRole("dialog");

    await userEvent.selectOptions(within(dialog).getByRole("combobox", { name: "Merge into" }), curatedActor.id);
    await userEvent.click(within(dialog).getByRole("button", { name: "Merge" }));

    expect(await screen.findByRole("heading", { name: rx(profile.name) })).toBeInTheDocument();
    expect(api.called(`POST /threat-actors/${proposedActor.id}/merge`)[0]?.body).toEqual({ into_id: curatedActor.id });
    expect(api.called(`GET /threat-actors/${curatedActor.id}`)).toHaveLength(1);
  });
});

describe("Actor page: overview", () => {
  it("summarizes the accepted techniques, the teams and systems touched, and when", async () => {
    renderActorPage(profile);
    await screen.findByRole("heading", { name: rx(profile.name) });

    const techniques = screen.getByText("Techniques (accepted)").parentElement!;
    expect(
      within(techniques)
        .getAllByRole("listitem")
        .map((li) => li.querySelector(".mono")?.textContent),
    ).toEqual(profile.summary.techniques.map((t) => t.id));
    const team = nth(profile.summary.workspaces, 0);
    expect(screen.getByText(`· ${team.reports} reports`)).toBeInTheDocument();
    expect(screen.getByText(`Systems: ${profile.summary.systems.map((s) => s.label).join(", ")}`)).toBeInTheDocument();
    expect(screen.getByText(/^First seen .+ · last seen .+$/)).toBeInTheDocument();
  });

  it("says nothing is known yet for an actor without accepted versions", async () => {
    renderActorPage(unknownProfile, {
      routes: {
        "GET /threat-actors/:id": {
          ...unknownProfile,
          summary: {
            ...profile.summary,
            techniques: [],
            workspaces: [],
            systems: [],
            first_seen: null,
            last_seen: null,
          },
        },
      },
    });

    expect(await screen.findByText("None yet.")).toBeInTheDocument();
    expect(screen.getByText("Nowhere yet.")).toBeInTheDocument();
    expect(screen.getByText("Not seen yet")).toBeInTheDocument();
    expect(screen.queryByText(/^Systems:/)).not.toBeInTheDocument();
  });

  it("counts one report in the singular and leaves out a last-seen equal to the first", async () => {
    const team = nth(profile.summary.workspaces, 0);
    const once = { ...profile.summary, last_seen: profile.summary.first_seen, workspaces: [{ ...team, reports: 1 }] };
    renderActorPage({ ...profile, summary: once });

    expect(await screen.findByText("· 1 report")).toBeInTheDocument();
    expect(screen.getByText(/^First seen [^·]+$/)).toBeInTheDocument();
  });

  it("lists the actor's live reports with their team and status", async () => {
    renderActorPage(profile);

    const link = await screen.findByRole("link", { name: rx(firstReport.title) });

    expect(link).toHaveAttribute("href", `/t/${firstReport.id}`);
    const row = link.closest("tr")!;
    expect(within(row).getByText(blueTeam.name)).toBeInTheDocument();
    expect(within(row).getByText(firstReport.status_label!.label)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Move\s+to another actor/ })).toBeDisabled();
  });

  it("says no reports are attributed yet, with nothing to move", async () => {
    renderActorPage(unknownProfile);

    expect(await screen.findByText("No TTP reports attributed yet")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /to another actor/ })).not.toBeInTheDocument();
  });

  it("shows the raw status of a report without a status label", async () => {
    const bare: TTPReportRow = { ...firstReport, status_label: undefined, completeness: undefined };
    renderActorPage({ ...profile, ttp_reports: [bare] });

    const row = (await screen.findByRole("link", { name: rx(bare.title) })).closest("tr")!;

    expect(within(row).getByText(bare.status)).toBeInTheDocument();
  });

  it("selects every report except the withdrawn one, and clears the selection again", async () => {
    renderActorPage(withWithdrawn);
    const all = await screen.findByRole("checkbox", { name: "Select every report" });

    expect(screen.getByRole("checkbox", { name: `Select ${lastReport.key}` })).toBeDisabled();
    await userEvent.click(all);
    expect(screen.getByRole("button", { name: `Move ${reports.length - 1} to another actor…` })).toBeEnabled();
    expect(screen.getByRole("checkbox", { name: `Select ${lastReport.key}` })).not.toBeChecked();
    expect(all).toBeChecked();

    await userEvent.click(all);
    expect(screen.getByRole("checkbox", { name: `Select ${firstReport.key}` })).not.toBeChecked();
  });

  it("moves the picked reports to another actor, then clears the pick and reloads the actor", async () => {
    const results: ReattributeResult[] = [
      { id: firstReport.id, key: firstReport.key, outcome: "new_version", reason: null, version: null },
    ];
    const { api } = renderActorPage(profile, {
      routes: { "POST /intel/ttp-reports/reattribute": { threat_actor: proposedActor, results } },
    });
    await userEvent.click(await screen.findByRole("checkbox", { name: `Select ${firstReport.key}` }));
    await userEvent.click(screen.getByRole("button", { name: "Move 1 to another actor…" }));
    const dialog = screen.getByRole("dialog");

    expect(within(dialog).getByRole("heading", { name: `Re-attribute ${firstReport.key}` })).toBeInTheDocument();
    await userEvent.selectOptions(within(dialog).getByRole("combobox", { name: "Move to" }), unknownProfile.id);
    await userEvent.type(within(dialog).getByPlaceholderText(/Different infrastructure/), "Different C2");
    await userEvent.click(within(dialog).getByRole("button", { name: /^Move 1 to/ }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.called("POST /intel/ttp-reports/reattribute")[0]?.body).toMatchObject({
      ttp_report_ids: [firstReport.id],
      threat_actor_id: unknownProfile.id,
      rationale: "Different C2",
    });
    expect(screen.getByRole("checkbox", { name: `Select ${firstReport.key}` })).not.toBeChecked();
    await waitFor(() => expect(api.called(`GET /threat-actors/${profile.id}`).length).toBeGreaterThan(1));
  });
});

describe("Actor page: replay", () => {
  const replayPath = `GET /threat-actors/${profile.id}/replay`;
  const enclave = nth(replay.enclaves!, 0);

  it("plays the actor per enclave and opens it full screen", async () => {
    renderActorPage(profile, { routes: { "GET /threat-actors/:id/replay": replay } });
    await openTab(profile, "Replay");

    expect(
      await screen.findByText(`One player per enclave (separate enclaves): ${replay.enclaves!.length} enclave(s).`),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Full screen" }));

    expect(screen.getByRole("dialog", { name: `Replay: ${profile.name}` })).toBeInTheDocument();
  });

  it("asks again with the versions awaiting a decision when the box is ticked", async () => {
    const { api } = renderActorPage(profile, { routes: { "GET /threat-actors/:id/replay": replay } });
    await openTab(profile, "Replay");
    await screen.findByText(/One player per enclave/);

    await userEvent.click(screen.getByRole("checkbox", { name: /Include versions awaiting a decision/ }));

    await waitFor(() =>
      expect(api.called(replayPath).map((c) => c.query.get("include_pending"))).toEqual([null, "true"]),
    );
  });

  it("describes a replay across the common operating picture", async () => {
    const cop: ActorReplay = { ...replay, mode: "cop", enclaves: undefined, keyframes: enclave.keyframes };
    renderActorPage(profile, { routes: { "GET /threat-actors/:id/replay": cop } });
    await openTab(profile, "Replay");

    expect(
      await screen.findByText("One player across the common operating picture (shared network)."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Full screen" })).toBeEnabled();
  });

  it.each([
    ["no enclaves", { ...replay, enclaves: [] }],
    ["a COP replay without keyframes", { ...replay, mode: "cop", enclaves: undefined }],
  ])("has nothing to play full screen with %s", async (_what, empty) => {
    renderActorPage(profile, { routes: { "GET /threat-actors/:id/replay": empty } });
    await openTab(profile, "Replay");

    expect(await screen.findByText("Nothing to replay")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Full screen" })).toBeDisabled();
  });

  it("shows a compiling message while the replay loads", async () => {
    renderActorPage(profile, { routes: { "GET /threat-actors/:id/replay": () => new Promise(() => undefined) } });
    await openTab(profile, "Replay");

    expect(screen.getByText("Compiling replay…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Full screen" })).toBeDisabled();
  });

  it("says why the replay could not be loaded", async () => {
    renderActorPage(profile, {
      routes: { "GET /threat-actors/:id/replay": reply(500, { detail: "Replay compiler failed" }) },
    });
    await openTab(profile, "Replay");

    const error = await screen.findByTestId("load-error");
    expect(within(error).getByText("Could not load the replay")).toBeInTheDocument();
    expect(within(error).getByText("Replay compiler failed")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Full screen" })).toBeDisabled();
  });

  it("loads the replay again on Try again", async () => {
    const { api } = renderActorPage(profile, { routes: { "GET /threat-actors/:id/replay": failOnce(replay) } });
    await openTab(profile, "Replay");
    const error = await screen.findByTestId("load-error");

    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByText(/One player per enclave/)).toBeInTheDocument();
    expect(api.called(replayPath)).toHaveLength(2);
  });

  it("works the same for an analyst", async () => {
    renderActorPage(profile, { me: analyst, routes: { "GET /threat-actors/:id/replay": replay } });
    await openTab(profile, "Replay");

    expect(await screen.findByText(/One player per enclave/)).toBeInTheDocument();
  });
});

describe("Actor page: moving to another actor", () => {
  it("regression: an unsaved brief on one actor does not carry over to another actor opened earlier", async () => {
    const other: ActorProfile = {
      ...proposedProfile,
      brief: { text: "The other actor's own brief.", tlp: "AMBER", updated_at: "2026-10-01T09:00:00Z" },
    };
    const api = mockApi({
      "GET /threat-actors/:id": (_c: unknown, p: Record<string, string>) => (p.id === other.id ? other : profile),
      "GET /threat-actors": catalog,
      "GET /workspaces": workspaces,
    });
    const { client } = renderPage(
      <>
        <ActorPage />
        <Link to={`/actors/${other.id}`}>the other actor</Link>
      </>,
      { me: lead, path: "/actors/:id", url: `/actors/${profile.id}` },
    );
    client.setQueryData(ik.actor(other.id), other); // read earlier in the session
    await openTab(profile, "Brief");
    await userEvent.type(screen.getByRole("textbox"), " Edited, not saved.");

    await userEvent.click(screen.getByRole("link", { name: "the other actor" }));
    await openTab(other, "Brief");

    expect(screen.getByRole("textbox")).toHaveValue("The other actor's own brief.");
    expect(api.called(`PUT /intel/threat-actors/${other.id}/brief`)).toEqual([]);
  });
});
