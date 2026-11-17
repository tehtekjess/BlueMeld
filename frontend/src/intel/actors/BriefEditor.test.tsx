import { describe, expect, it } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { reply } from "../../test/render";
import { findToast } from "../intelTestKit";
import { ik } from "../keys";
import { analyst, lead, openTab, profile, renderActorPage, unknownProfile } from "./actorTestKit";
import briefVersion from "../../test/fixtures/api/intel-brief-version.json";
import type { ActorProfile, BriefVersion } from "@shared/types";

const brief = profile.brief!;
const published = profile.brief_versions[0]!;
/** What POST …/brief/publish returns for the next version. */
const nextVersion: BriefVersion = { ...(briefVersion as unknown as BriefVersion), number: published.number + 1 };
const savedPath = `PUT /intel/threat-actors/${profile.id}/brief`;
const publishPath = `POST /intel/threat-actors/${profile.id}/brief/publish`;
/** The recorded actor with a saved brief that was never published. */
const neverPublished: ActorProfile = { ...profile, brief_versions: [] };

/** PUT …/brief answers with what it was sent, as the server stores it. */
function echoBrief(call: { body: unknown }) {
  const body = call.body as { brief_text: string; brief_tlp: string };
  return { text: body.brief_text, tlp: body.brief_tlp, updated_at: "2026-10-02T04:00:00Z" };
}

const briefBox = () => screen.getByRole("textbox");
const tlpSelect = () => screen.getByRole("combobox", { name: "TLP" });

describe("Actor brief: saving", () => {
  it("shows the saved brief and its marking, with nothing to save", async () => {
    renderActorPage(profile, { me: analyst });
    await openTab(profile, "Brief");

    expect(briefBox()).toHaveValue(brief.text);
    expect(tlpSelect()).toHaveValue(brief.tlp);
    expect(screen.getByRole("button", { name: "Saved" })).toBeDisabled();
    expect(screen.getByText(/^Saved .+/, { selector: "span" })).toBeInTheDocument();
  });

  it("lets an analyst save the brief, but not publish it", async () => {
    const { api } = renderActorPage(profile, {
      me: analyst,
      routes: { "PUT /intel/threat-actors/:id/brief": echoBrief },
    });
    await openTab(profile, "Brief");

    await userEvent.type(briefBox(), " Expect a new lure.");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await findToast("Brief saved")).toBeInTheDocument();
    expect(api.called(savedPath)[0]?.body).toEqual({
      brief_text: `${brief.text} Expect a new lure.`,
      brief_tlp: "AMBER",
    });
    expect(screen.getByRole("button", { name: "Saved" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: /Publish/ })).not.toBeInTheDocument();
    expect(screen.getByText("Only the Fusion cell lead publishes briefs to Management.")).toBeInTheDocument();
  });

  it("keeps the edit unsaved, and says why, when saving fails", async () => {
    renderActorPage(profile, {
      me: analyst,
      routes: {
        "PUT /intel/threat-actors/:id/brief": reply(422, { detail: "The brief is longer than 50,000 characters" }),
      },
    });
    await openTab(profile, "Brief");

    await userEvent.type(briefBox(), "!");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await findToast("The brief is longer than 50,000 characters")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    expect(briefBox()).toHaveValue(`${brief.text}!`);
  });

  it("offers every marking, above the analyst's AMBER clearance too, and never 'Not set'", async () => {
    renderActorPage(profile, { me: analyst });
    await openTab(profile, "Brief");

    const options = within(tlpSelect())
      .getAllByRole("option")
      .map((o) => o.textContent);

    expect(options).toEqual(["TLP:CLEAR", "TLP:GREEN", "TLP:AMBER", "TLP:AMBER+STRICT", "TLP:RED"]);
  });

  it("saves a change of marking alone", async () => {
    const { api } = renderActorPage(profile, {
      me: analyst,
      routes: { "PUT /intel/threat-actors/:id/brief": echoBrief },
    });
    await openTab(profile, "Brief");

    await userEvent.selectOptions(tlpSelect(), "AMBER+STRICT");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(api.called(savedPath)[0]?.body).toEqual({ brief_text: brief.text, brief_tlp: "AMBER+STRICT" }),
    );
  });

  it("starts an unsaved brief empty at AMBER, with nothing published", async () => {
    renderActorPage(unknownProfile, { me: analyst });
    await openTab(unknownProfile, "Brief");

    expect(briefBox()).toHaveValue("");
    expect(tlpSelect()).toHaveValue("AMBER");
    expect(screen.getByText("Not saved yet")).toBeInTheDocument();
    expect(screen.getByText("Never published.")).toBeInTheDocument();
  });

  it("shows the latest published brief beside the editor", async () => {
    renderActorPage(profile);
    await openTab(profile, "Brief");

    const latest = screen.getByText(/^Latest:/);

    expect(latest).toHaveTextContent(`v${published.number}`);
    expect(latest).toHaveTextContent(`TLP:${published.tlp}`);
    expect(latest).toHaveTextContent(`by ${published.published_by_name}`);
    expect(within(latest).getByText(published.change_note)).toBeInTheDocument();
  });
});

describe("Actor brief: live refresh", () => {
  it("takes over a brief someone else saved when there are no unsaved edits", async () => {
    let current = profile;
    const { client } = renderActorPage(profile, { me: analyst, routes: { "GET /threat-actors/:id": () => current } });
    await openTab(profile, "Brief");

    current = { ...profile, brief: { text: "Rewritten by Ivy.", tlp: "RED", updated_at: "2026-10-02T05:00:00Z" } };
    await act(() => client.invalidateQueries({ queryKey: ik.actor(profile.id) }));

    await waitFor(() => expect(briefBox()).toHaveValue("Rewritten by Ivy."));
    expect(tlpSelect()).toHaveValue("RED");
  });

  it("keeps unsaved edits when someone else saves the brief", async () => {
    let current = profile;
    const { api, client } = renderActorPage(profile, {
      me: analyst,
      routes: { "GET /threat-actors/:id": () => current },
    });
    await openTab(profile, "Brief");
    await userEvent.clear(briefBox());
    await userEvent.type(briefBox(), "My draft.");

    current = { ...profile, brief: { text: "Rewritten by Ivy.", tlp: "RED", updated_at: "2026-10-02T05:00:00Z" } };
    await act(() => client.invalidateQueries({ queryKey: ik.actor(profile.id) }));

    await waitFor(() => expect(api.called(`GET /threat-actors/${profile.id}`)).toHaveLength(2));
    expect(briefBox()).toHaveValue("My draft.");
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("takes the fresh marking someone else saved while the text has unsaved edits (regression KD-27)", async () => {
    let current = profile;
    const { client } = renderActorPage(profile, { me: analyst, routes: { "GET /threat-actors/:id": () => current } });
    await openTab(profile, "Brief");
    await userEvent.clear(briefBox());
    await userEvent.type(briefBox(), "My draft.");
    current = { ...profile, brief: { text: "Rewritten by Ivy.", tlp: "RED", updated_at: "2026-10-02T05:00:00Z" } };

    await act(() => client.invalidateQueries({ queryKey: ik.actor(profile.id) }));

    await waitFor(() => expect(tlpSelect()).toHaveValue("RED"));
    expect(briefBox()).toHaveValue("My draft.");
  });

  it("saves the fresh marking, not the stale one, after someone else saved the brief (regression KD-27)", async () => {
    let current = profile;
    const { api, client } = renderActorPage(profile, {
      me: analyst,
      routes: { "GET /threat-actors/:id": () => current, [savedPath]: echoBrief },
    });
    await openTab(profile, "Brief");
    await userEvent.clear(briefBox());
    await userEvent.type(briefBox(), "My draft.");
    current = { ...profile, brief: { text: "Rewritten by Ivy.", tlp: "RED", updated_at: "2026-10-02T05:00:00Z" } };
    await act(() => client.invalidateQueries({ queryKey: ik.actor(profile.id) }));
    await waitFor(() => expect(tlpSelect()).toHaveValue("RED"));

    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(api.called(savedPath)).toHaveLength(1));
    expect(api.called(savedPath)[0]?.body).toEqual({ brief_text: "My draft.", brief_tlp: "RED" });
  });
});

describe("Actor brief: publishing (Intel lead)", () => {
  it("publishes the saved brief with a change note and shows the published briefs", async () => {
    const { api } = renderActorPage(profile, {
      routes: { "POST /intel/threat-actors/:id/brief/publish": nextVersion },
    });
    await openTab(profile, "Brief");

    await userEvent.click(screen.getByRole("button", { name: "Publish…" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: `Publish the ${profile.name} brief` })).toBeInTheDocument();
    expect(within(dialog).getByText(`TLP:${brief.tlp}`)).toBeInTheDocument();
    const publish = within(dialog).getByRole("button", { name: `Publish v${published.number + 1}` });
    expect(publish).toBeDisabled();
    await userEvent.click(within(dialog).getByPlaceholderText("What is new in this brief"));
    await userEvent.paste("Second lure seen at Blue team 2.");
    await userEvent.click(publish);

    expect(await findToast(`Brief v${nextVersion.number} published to Management`)).toBeInTheDocument();
    expect(api.called(publishPath)[0]?.body).toEqual({
      change_note: "Second lure seen at Blue team 2.",
      tlp: brief.tlp,
      share_with_teams: false, // a brief naming a team stays with Management unless shared
    });
    expect(api.called(savedPath)).toHaveLength(0);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Published briefs/ })).toHaveAttribute("aria-selected", "true");
  });

  it("shares the brief with the teams when asked, and says so", async () => {
    const { api } = renderActorPage(profile, {
      routes: { "POST /intel/threat-actors/:id/brief/publish": nextVersion },
    });
    await openTab(profile, "Brief");
    await userEvent.click(screen.getByRole("button", { name: "Publish…" }));
    const dialog = screen.getByRole("dialog");
    await userEvent.click(within(dialog).getByPlaceholderText("What is new in this brief"));
    await userEvent.paste("Shared with the teams.");

    await userEvent.click(within(dialog).getByRole("checkbox", { name: /^Share it with the/ }));
    await userEvent.click(within(dialog).getByRole("button", { name: /^Publish v/ }));

    expect(await findToast(new RegExp(`Brief v${nextVersion.number} published to Management and the `))).toBeTruthy();
    expect((api.called(publishPath)[0]?.body as { share_with_teams: boolean }).share_with_teams).toBe(true);
  });

  it("saves unsaved edits first, then publishes at the marking chosen", async () => {
    const { api } = renderActorPage(profile, {
      routes: {
        "PUT /intel/threat-actors/:id/brief": echoBrief,
        "POST /intel/threat-actors/:id/brief/publish": nextVersion,
      },
    });
    await openTab(profile, "Brief");

    await userEvent.selectOptions(tlpSelect(), "GREEN");
    await userEvent.click(screen.getByRole("button", { name: "Publish…" }));
    const dialog = await screen.findByRole("dialog");
    expect(api.called(savedPath)[0]?.body).toEqual({ brief_text: brief.text, brief_tlp: "GREEN" });
    expect(within(dialog).getByText("TLP:GREEN")).toBeInTheDocument();
    await userEvent.type(within(dialog).getByPlaceholderText("What is new in this brief"), "Released wider.");
    await userEvent.click(within(dialog).getByRole("button", { name: /^Publish v/ }));

    await waitFor(() =>
      expect(api.called(publishPath)[0]?.body).toEqual({
        change_note: "Released wider.",
        tlp: "GREEN",
        share_with_teams: false,
      }),
    );
  });

  it("saves the edits once when Publish… is clicked twice (regression: Publish… stayed enabled while it saved)", async () => {
    const { api } = renderActorPage(profile, {
      routes: { "PUT /intel/threat-actors/:id/brief": () => new Promise(() => undefined) },
    });
    await openTab(profile, "Brief");
    await userEvent.type(briefBox(), "!");
    const publish = screen.getByRole("button", { name: "Publish…" });

    fireEvent.click(publish);
    fireEvent.click(publish);

    expect(api.called(savedPath)).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("does not open the publish dialog when saving the edits first fails", async () => {
    const { api } = renderActorPage(profile, {
      routes: { "PUT /intel/threat-actors/:id/brief": reply(409, { detail: "The actor was merged" }) },
    });
    await openTab(profile, "Brief");

    await userEvent.type(briefBox(), "!");
    await userEvent.click(screen.getByRole("button", { name: "Publish…" }));

    expect(await findToast("The actor was merged")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.called(publishPath)).toHaveLength(0);
  });

  it("suggests 'First brief.' as the note when nothing was published yet", async () => {
    renderActorPage(neverPublished);
    await openTab(neverPublished, "Brief");

    await userEvent.click(screen.getByRole("button", { name: "Publish…" }));
    const dialog = screen.getByRole("dialog");

    expect(within(dialog).getByPlaceholderText("What is new in this brief")).toHaveValue("First brief.");
    expect(within(dialog).getByRole("button", { name: "Publish v1" })).toBeEnabled();
  });

  it.each([
    ["an empty brief", ""],
    ["a brief of spaces only", "   "],
  ])("cannot publish %s", async (_what, text) => {
    renderActorPage({ ...unknownProfile, brief: { text, tlp: "AMBER", updated_at: brief.updated_at } });
    await openTab(unknownProfile, "Brief");

    expect(screen.getByRole("button", { name: "Publish…" })).toBeDisabled();
  });

  it.each([
    [403, "Only the Intel lead publishes actor briefs"],
    [422, "Write the change note"],
  ])("keeps the dialog open and shows the message when publishing is refused (%i)", async (status, detail) => {
    renderActorPage(profile, { routes: { "POST /intel/threat-actors/:id/brief/publish": reply(status, { detail }) } });
    await openTab(profile, "Brief");

    await userEvent.click(screen.getByRole("button", { name: "Publish…" }));
    const dialog = screen.getByRole("dialog");
    await userEvent.type(within(dialog).getByPlaceholderText("What is new in this brief"), "Update.");
    await userEvent.click(within(dialog).getByRole("button", { name: /^Publish v/ }));

    expect(await findToast(detail)).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Brief" })).toHaveAttribute("aria-selected", "true");
  });

  it("closes the publish dialog on Cancel without publishing", async () => {
    const { api } = renderActorPage(profile);
    await openTab(profile, "Brief");

    await userEvent.click(screen.getByRole("button", { name: "Publish…" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.called(publishPath)).toHaveLength(0);
  });

  it("offers the lead the same markings as an analyst", async () => {
    renderActorPage(profile, { me: lead });
    await openTab(profile, "Brief");

    expect(within(tlpSelect()).getAllByRole("option")).toHaveLength(5);
  });
});
