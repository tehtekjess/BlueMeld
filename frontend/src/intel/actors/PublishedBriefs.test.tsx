import { describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { failOnce, nth, reply } from "../../test/render";
import { never } from "../intelTestKit";
import { openTab, profile, proposedActor, renderActorPage, unknownActor, unknownProfile } from "./actorTestKit";
import actorReplay from "../../test/fixtures/api/intel-actor-replay.json";
import briefVersionSample from "../../test/fixtures/api/intel-brief-version.json";
import type { ActorProfile, BriefVersion } from "@shared/types";

const version = briefVersionSample as unknown as BriefVersion;
const listed = nth(profile.brief_versions, 0);
const reports = profile.ttp_reports!;
const [r4, r5, r6] = [nth(reports, 3), nth(reports, 4), nth(reports, 5)];

/** A moved report entry: the report `t` now belongs to `to`. */
function moved(t: (typeof reports)[number], to: { id: string; name: string; is_default: boolean }) {
  return { ttp_report_id: t.id, key: t.key, attack_id: t.attack_id, to };
}

/** The recorded brief with three of its reports since moved: two to the proposal, one to the default actor. */
const movedThree = [moved(r5, proposedActor), moved(r6, proposedActor), moved(r4, unknownActor)];
const withMoves: ActorProfile = { ...profile, brief_versions: [{ ...listed, moved: movedThree }] };

function renderBriefs(actor: ActorProfile, routes: Record<string, unknown> = {}) {
  return renderActorPage(actor, { routes: { "GET /actor-brief-versions/:id": version, ...routes } });
}

async function openBrief(actor: ActorProfile = profile) {
  await openTab(actor, /Published briefs/);
  await userEvent.click(screen.getByRole("button", { name: "Open" }));
  return screen.getByRole("dialog");
}

describe("Published briefs: list", () => {
  it("lists each published brief with its marking, note, reports and publisher", async () => {
    renderBriefs(profile);
    await openTab(profile, /Published briefs/);

    const row = screen.getByText(`v${listed.number}`).closest("tr")!;

    expect(screen.getByRole("tab", { name: /Published briefs/ })).toHaveTextContent(
      `Published briefs${profile.brief_versions.length}`,
    );
    expect(within(row).getByText(`TLP:${listed.tlp}`)).toBeInTheDocument();
    expect(within(row).getByText(listed.change_note)).toBeInTheDocument();
    expect(within(row).getByText(String(listed.report_count))).toBeInTheDocument();
    expect(within(row).getByText(listed.published_by_name!)).toBeInTheDocument();
  });

  it("says no brief has been published yet", async () => {
    renderBriefs(unknownProfile);
    await openTab(unknownProfile, /Published briefs/);

    expect(screen.getByText("No published briefs yet")).toBeInTheDocument();
  });

  it("notes reports that moved to other actors since, grouped by their new actor", async () => {
    renderBriefs(withMoves);
    await openTab(withMoves, /Published briefs/);

    expect(
      screen.getByText(
        `3 moved: ${r5.key}, ${r6.key} now belong to ${proposedActor.name}; ${r4.key} now belongs to ${unknownActor.name}`,
      ),
    ).toBeInTheDocument();
  });
});

describe("Published briefs: one brief", () => {
  it("opens a brief as Management received it, with its text and versions", async () => {
    const { api } = renderBriefs(profile);

    const dialog = await openBrief();

    expect(
      await within(dialog).findByRole("heading", { name: `${version.threat_actor!.name} brief v${version.number}` }),
    ).toBeInTheDocument();
    expect(api.called(`GET /actor-brief-versions/${listed.id}`)).toHaveLength(1);
    expect(within(dialog).getByText(version.brief_text!)).toBeInTheDocument();
    expect(within(dialog).getByText(version.change_note)).toBeInTheDocument();
    expect(
      within(dialog).getByText(new RegExp(`by ${version.published_by_name!} · ${version.report_count} reports`)),
    ).toBeInTheDocument();
    const items = within(within(dialog).getByText("Versions in this brief").parentElement!).getAllByRole("listitem");
    expect(items).toHaveLength(version.versions!.length);
    const first = nth(version.versions!, 0);
    expect(within(dialog).getByRole("link", { name: `${first.title} v${first.number}` })).toHaveAttribute(
      "href",
      `/versions/${first.id}`,
    );
  });

  it("closes the dialog and leaves for the version when a version is opened", async () => {
    renderBriefs(profile);
    const dialog = await openBrief();
    const first = nth(version.versions!, 0);

    await userEvent.click(await within(dialog).findByRole("link", { name: `${first.title} v${first.number}` }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByTestId("navigated-away")).toBeInTheDocument();
  });

  it("warns that reports moved since, and asks for a new brief", async () => {
    renderBriefs(withMoves, { "GET /actor-brief-versions/:id": { ...version, moved: [moved(r5, proposedActor)] } });

    const dialog = await openBrief(withMoves);

    expect(
      await within(dialog).findByText(
        `Since this brief was published, 1 of its reports moved to another actor: ${r5.key} now belongs to ${proposedActor.name}. Publish a new brief to bring Management up to date.`,
      ),
    ).toBeInTheDocument();
  });

  it("shows a spinner under a plain title while the brief loads", async () => {
    renderBriefs(profile, { "GET /actor-brief-versions/:id": never });

    const dialog = await openBrief();

    expect(within(dialog).getByRole("heading", { name: "Brief" })).toBeInTheDocument();
    expect(within(dialog).getByText("Loading…")).toBeInTheDocument();
  });

  it("shows a load error instead of an endless spinner when the brief fails to load (regression KD-22)", async () => {
    renderBriefs(profile, { "GET /actor-brief-versions/:id": reply(500, { detail: "Database unavailable" }) });

    const dialog = await openBrief();

    const error = await within(dialog).findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the brief");
    expect(error).toHaveTextContent("Database unavailable");
    expect(within(dialog).queryByText("Loading…")).not.toBeInTheDocument();
  });

  it("loads the brief again on Try again (regression KD-22)", async () => {
    const { api } = renderBriefs(profile, { "GET /actor-brief-versions/:id": failOnce(version) });
    const dialog = await openBrief();
    const error = await within(dialog).findByTestId("load-error");

    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await within(dialog).findByText(version.brief_text!)).toBeInTheDocument();
    expect(api.called(`GET /actor-brief-versions/${listed.id}`)).toHaveLength(2);
  });

  it("names a brief without its actor 'Actor', and leaves out an empty note and version list", async () => {
    renderBriefs(profile, {
      "GET /actor-brief-versions/:id": { ...version, threat_actor: undefined, change_note: "", versions: [] },
    });

    const dialog = await openBrief();

    expect(await within(dialog).findByRole("heading", { name: `Actor brief v${version.number}` })).toBeInTheDocument();
    expect(within(dialog).queryByText("Versions in this brief")).not.toBeInTheDocument();
    expect(dialog.querySelector(".callout")).toBeNull();
  });
});

describe("Published briefs: replay as published", () => {
  const replayPath = `GET /actor-brief-versions/${listed.id}/replay`;
  const replayName = `Replay: ${version.threat_actor!.name} · brief v${version.number}`;

  it("plays the replay the brief was released with, and Escape closes it before the dialog", async () => {
    const { api } = renderBriefs(profile, { "GET /actor-brief-versions/:id/replay": actorReplay });
    const dialog = await openBrief();

    await userEvent.click(await within(dialog).findByRole("button", { name: "Replay as published" }));

    const overlay = screen.getByRole("dialog", { name: replayName });
    await waitFor(() => expect(within(overlay).queryByText("Compiling replay…")).not.toBeInTheDocument());
    expect(api.called(replayPath)).toHaveLength(1);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: replayName })).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: `${version.threat_actor!.name} brief v${version.number}` }),
    ).toBeInTheDocument();
  });

  it("says why the replay could not be loaded, and closes", async () => {
    renderBriefs(profile, {
      "GET /actor-brief-versions/:id/replay": reply(403, { detail: "The replay is above your TLP clearance" }),
    });
    const dialog = await openBrief();
    await userEvent.click(await within(dialog).findByRole("button", { name: "Replay as published" }));
    const overlay = screen.getByRole("dialog", { name: replayName });

    expect(await within(overlay).findByText("The replay is above your TLP clearance")).toBeInTheDocument();
    await userEvent.click(within(overlay).getByRole("button", { name: "Close" }));

    expect(screen.queryByRole("dialog", { name: replayName })).not.toBeInTheDocument();
  });
});
