import { describe, expect, it } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link } from "react-router-dom";
import { failOnce, mockApi, renderPage, reply, type ApiCall } from "../test/render";
import { fmtTime } from "@shared/format";
import { BulletinComposer } from "./BulletinComposer";
import { findToast, never } from "./intelTestKit";
import { ik } from "./keys";
import {
  analyst,
  bodyOf,
  composerReady,
  draft,
  lead,
  published,
  renderComposer,
  savedFrom,
  scheduled,
  workspaces,
} from "./bulletins/bulletinTestKit";
import type { Bulletin } from "@shared/types";

const titleBox = () => screen.getAllByRole("textbox")[0]!;
const createRoute = "POST /intel/bulletins";
const patchRoute = `PATCH /intel/bulletins/${draft.id}`;
const publishRoute = `POST /intel/bulletins/${draft.id}/publish`;

async function openPublish() {
  await userEvent.click(screen.getByRole("button", { name: "Publish…" }));
  return screen.getByRole("dialog");
}

describe("Advisory composer: states", () => {
  it("shows a spinner while the advisory loads", () => {
    renderComposer(draft, { routes: { "GET /intel/bulletins/:id": never } });

    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("says not found for an unknown advisory", async () => {
    renderComposer(draft, { routes: { "GET /intel/bulletins/:id": reply(404, { detail: "Bulletin not found" }) } });

    expect(await screen.findByText("Not found")).toBeInTheDocument();
  });
  it("shows a load error, not 'Not found', when the advisory fails to load for another reason (regression KD-19)", async () => {
    renderComposer(draft, { routes: { "GET /intel/bulletins/:id": reply(500, { detail: "Database unavailable" }) } });

    const error = await screen.findByTestId("load-error");

    expect(error).toHaveTextContent("Could not load this advisory");
    expect(error).toHaveTextContent("Database unavailable");
    expect(screen.queryByText("Not found")).not.toBeInTheDocument();
  });

  it("loads the advisory again on Try again (regression KD-19)", async () => {
    const { api } = renderComposer(draft, { routes: { "GET /intel/bulletins/:id": failOnce(draft) } });
    const error = await screen.findByTestId("load-error");

    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    await composerReady(draft);
    expect(api.called(`GET /intel/bulletins/${draft.id}`)).toHaveLength(2);
    expect(screen.queryByTestId("load-error")).not.toBeInTheDocument();
  });

  it.each([
    [403, "You cannot see this bulletin"],
    [409, "Conflict"],
  ])("shows a load error, not 'Not found', for a %i", async (status, detail) => {
    renderComposer(draft, { routes: { "GET /intel/bulletins/:id": reply(status, { detail }) } });

    expect(await screen.findByTestId("load-error")).toHaveTextContent(detail);
    expect(screen.queryByText("Not found")).not.toBeInTheDocument();
  });
});

describe("Advisory composer: a new advisory", () => {
  it("starts empty: GREEN, every team, no sources, and the title focused", () => {
    renderComposer(null);

    expect(screen.getByRole("heading", { name: "New advisory" })).toBeInTheDocument();
    expect(titleBox()).toHaveFocus();
    expect(screen.getByRole("combobox", { name: "TLP" })).toHaveValue("GREEN");
    expect(screen.getByRole("checkbox", { name: /All blue teams/ })).toBeChecked();
    expect(screen.getByText("Not linked to any TTP report.")).toBeInTheDocument();
    expect(screen.getByText("None yet")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete draft" })).not.toBeInTheDocument();
  });

  it("cannot be saved or published until it has a title", async () => {
    renderComposer(null);

    expect(screen.getByRole("button", { name: "Save draft" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Publish…" })).toBeDisabled();
    await userEvent.type(titleBox(), "  ");
    expect(screen.getByRole("button", { name: "Save draft" })).toBeDisabled();
  });

  it("creates the draft with everything the lead wrote, then moves to its own page", async () => {
    const { api } = renderComposer(null);

    await userEvent.click(titleBox());
    await userEvent.paste("Password spraying against VPN gateways");
    await userEvent.click(screen.getAllByRole("textbox")[1]!);
    await userEvent.paste("Slow spraying from rotating addresses.");
    await userEvent.click(screen.getByRole("button", { name: "Save draft" }));

    expect(await screen.findByTestId("navigated-away")).toBeInTheDocument();
    expect(bodyOf(api, createRoute)).toEqual({
      title: "Password spraying against VPN gateways",
      body: "Slow spraying from rotating addresses.",
      what_to_look_for: "",
      target_class: "",
      technique_ids: [],
      indicators: [],
      tlp: "GREEN",
      all_workspaces: true,
      workspace_ids: [],
      source_note: "",
      source_ttp_report_ids: [],
      name_source: false,
    });
  });

  it("does not send the source choice when an analyst saves", async () => {
    const { api } = renderComposer(null, { me: analyst });

    await userEvent.type(titleBox(), "Analyst draft");
    await userEvent.click(screen.getByRole("button", { name: "Save draft" }));

    await waitFor(() => expect(api.called(createRoute)).toHaveLength(1));
    expect(bodyOf(api, createRoute)).not.toHaveProperty("name_source");
  });

  it("stays on the new advisory and says why when creating it fails", async () => {
    renderComposer(null, { routes: { [createRoute]: reply(422, { detail: "Unknown TLP" }) } });

    await userEvent.type(titleBox(), "Bad marking");
    await userEvent.click(screen.getByRole("button", { name: "Save draft" }));

    expect(await findToast("Unknown TLP")).toBeInTheDocument();
    expect(screen.queryByTestId("navigated-away")).not.toBeInTheDocument();
    expect(titleBox()).toHaveValue("Bad marking");
  });

  it("saves a new advisory first when it is published straight away", async () => {
    const { api } = renderComposer(null, {
      routes: { "POST /intel/bulletins/:id/publish": { ...draft, status: "published" } },
    });

    await userEvent.type(titleBox(), "Publish at once");
    const dialog = await openPublish();
    expect(within(dialog).getByText("Your changes are saved first.")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Publish now" }));

    await waitFor(() => expect(api.called(publishRoute)).toHaveLength(1));
    expect(bodyOf(api, createRoute).title).toBe("Publish at once");
  });

  it("creates one draft when it is published while its save is still running (regression: a duplicate draft)", async () => {
    let finishCreate!: () => void;
    const createHeld = new Promise<void>((resolve) => (finishCreate = resolve));
    const { api } = renderComposer(null, {
      routes: {
        [createRoute]: async (call: ApiCall) => (await createHeld, savedFrom(draft)(call)),
        "POST /intel/bulletins/:id/publish": { ...draft, status: "published" },
      },
    });
    await userEvent.type(titleBox(), "Publish at once");
    await userEvent.click(screen.getByRole("button", { name: "Save draft" }));
    const dialog = await openPublish();

    await userEvent.click(within(dialog).getByRole("button", { name: "Publish now" }));
    finishCreate();

    await waitFor(() => expect(api.called(publishRoute)).toHaveLength(1));
    expect(api.called(createRoute)).toHaveLength(1);
  });
});

describe("Advisory composer: editing a draft", () => {
  it("loads the draft and has nothing to save until something changes", async () => {
    renderComposer(draft);
    await composerReady(draft);

    expect(titleBox()).toHaveValue(draft.title);
    expect(screen.getByDisplayValue(draft.what_to_look_for)).toBeInTheDocument();
    expect(screen.getByDisplayValue(draft.target_class)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save draft" })).toBeDisabled();
    expect(screen.getByText("draft")).toBeInTheDocument();
  });

  it("saves every field of the edited draft", async () => {
    const { api } = renderComposer(draft);
    await composerReady(draft);

    await userEvent.type(screen.getByDisplayValue(draft.target_class), " and payroll");
    await userEvent.click(screen.getByRole("button", { name: "Save draft" }));

    expect(await findToast("Saved")).toBeInTheDocument();
    expect(bodyOf(api, patchRoute)).toEqual({
      title: draft.title,
      body: draft.body,
      what_to_look_for: draft.what_to_look_for,
      target_class: `${draft.target_class} and payroll`,
      technique_ids: draft.technique_ids,
      indicators: draft.indicators,
      tlp: draft.tlp,
      all_workspaces: true,
      workspace_ids: [],
      source_note: "",
      source_ttp_report_ids: [],
      name_source: false,
    });
    expect(screen.getByRole("button", { name: "Save draft" })).toBeDisabled();
  });

  it("refuses to save a draft whose title was cleared", async () => {
    const { api } = renderComposer(draft);
    await composerReady(draft);

    await userEvent.clear(titleBox());
    await userEvent.click(screen.getByRole("button", { name: "Save draft" }));

    expect(await findToast("A title is required")).toBeInTheDocument();
    expect(api.called(patchRoute)).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Publish…" })).toBeDisabled();
    expect(screen.getByRole("heading", { name: "Advisory" })).toBeInTheDocument();
  });

  it("says why a save failed and keeps the edits", async () => {
    renderComposer(draft, { routes: { "PATCH /intel/bulletins/:id": reply(409, { detail: "Already published" }) } });
    await composerReady(draft);

    await userEvent.type(titleBox(), " (v2)");
    await userEvent.click(screen.getByRole("button", { name: "Save draft" }));

    expect(await findToast("Already published")).toBeInTheDocument();
    expect(titleBox()).toHaveValue(`${draft.title} (v2)`);
    expect(screen.getByRole("button", { name: "Save draft" })).toBeEnabled();
  });

  it("deletes the draft after confirmation and goes back to the list", async () => {
    const { api } = renderComposer(draft, { routes: { "DELETE /intel/bulletins/:id": {} } });
    await composerReady(draft);

    await userEvent.click(screen.getByRole("button", { name: "Delete draft" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("This cannot be undone.")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    expect(await screen.findByTestId("navigated-away")).toBeInTheDocument();
    expect(api.called(`DELETE /intel/bulletins/${draft.id}`)).toHaveLength(1);
  });

  it("keeps the delete dialog open with the reason when deleting fails", async () => {
    renderComposer(draft, { routes: { "DELETE /intel/bulletins/:id": reply(409, { detail: "Already published" }) } });
    await composerReady(draft);

    await userEvent.click(screen.getByRole("button", { name: "Delete draft" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" }));

    expect(await within(screen.getByRole("dialog")).findByRole("alert")).toHaveTextContent("Already published");
    expect(screen.queryByTestId("navigated-away")).not.toBeInTheDocument();
  });

  it("takes over a refreshed draft when there are no unsaved edits", async () => {
    let current: Bulletin = draft;
    const { client } = renderComposer(draft, { routes: { "GET /intel/bulletins/:id": () => current } });
    await composerReady(draft);
    current = { ...draft, title: "Renamed by Ivy" };

    await act(() => client.invalidateQueries({ queryKey: ik.bulletin(draft.id) }));

    await waitFor(() => expect(titleBox()).toHaveValue("Renamed by Ivy"));
    expect(screen.getByRole("button", { name: "Save draft" })).toBeDisabled();
  });

  it("keeps unsaved edits across a refresh, and takes the fresh values in the fields not edited (regression KD-27)", async () => {
    let current: Bulletin = draft;
    const { client } = renderComposer(draft, { routes: { "GET /intel/bulletins/:id": () => current } });
    await composerReady(draft);
    await userEvent.type(screen.getByDisplayValue(draft.target_class), "!");
    current = { ...draft, title: "Renamed by Ivy" };

    await act(() => client.invalidateQueries({ queryKey: ik.bulletin(draft.id) }));

    await waitFor(() => expect(titleBox()).toHaveValue("Renamed by Ivy"));
    expect(screen.getByDisplayValue(`${draft.target_class}!`)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save draft" })).toBeEnabled();
  });

  it("saves the fresh values of the fields not edited after a refresh (regression KD-27)", async () => {
    let current: Bulletin = draft;
    const { api, client } = renderComposer(draft, { routes: { "GET /intel/bulletins/:id": () => current } });
    await composerReady(draft);
    await userEvent.type(screen.getByDisplayValue(draft.target_class), "!");
    current = { ...draft, title: "Renamed by Ivy" };
    await act(() => client.invalidateQueries({ queryKey: ik.bulletin(draft.id) }));
    await waitFor(() => expect(titleBox()).toHaveValue("Renamed by Ivy"));

    await userEvent.click(screen.getByRole("button", { name: "Save draft" }));

    await waitFor(() => expect(api.called(patchRoute)).toHaveLength(1));
    expect(bodyOf(api, patchRoute)).toMatchObject({
      title: "Renamed by Ivy",
      target_class: `${draft.target_class}!`,
    });
  });
});

describe("Advisory composer: publishing (Intel lead)", () => {
  it("publishes a saved draft now and goes back to the list", async () => {
    const { api } = renderComposer(draft, {
      routes: { "POST /intel/bulletins/:id/publish": { ...draft, status: "published" } },
    });
    await composerReady(draft);

    const dialog = await openPublish();
    expect(within(dialog).getByRole("heading", { name: "Publish the advisory" })).toBeInTheDocument();
    expect(within(dialog).queryByText("Your changes are saved first.")).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Publish now" }));

    expect(await screen.findByTestId("navigated-away")).toBeInTheDocument();
    expect(api.called(publishRoute)[0]?.body).toEqual({});
    expect(api.called(patchRoute)).toHaveLength(0);
    expect(await findToast("Advisory published")).toBeInTheDocument();
  });

  it("saves unsaved edits before publishing", async () => {
    const { api } = renderComposer(draft, {
      routes: { "POST /intel/bulletins/:id/publish": { ...draft, status: "published" } },
    });
    await composerReady(draft);

    await userEvent.type(titleBox(), " (final)");
    const dialog = await openPublish();
    expect(within(dialog).getByText("Your changes are saved first.")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Publish now" }));

    await waitFor(() => expect(api.called(publishRoute)).toHaveLength(1));
    expect(bodyOf(api, patchRoute).title).toBe(`${draft.title} (final)`);
  });

  it("schedules the release for the time chosen", async () => {
    const when = "2026-10-05T09:30";
    const due = new Date(when).toISOString();
    const { api } = renderComposer(draft, {
      routes: { "POST /intel/bulletins/:id/publish": { ...draft, status: "scheduled", scheduled_for: due } },
    });
    await composerReady(draft);

    const dialog = await openPublish();
    await userEvent.click(within(dialog).getByRole("radio", { name: /Schedule for/ }));
    expect(within(dialog).getByRole("button", { name: "Schedule" })).toBeDisabled();
    await userEvent.type(dialog.querySelector<HTMLInputElement>('input[type="datetime-local"]')!, when);
    await userEvent.click(within(dialog).getByRole("button", { name: "Schedule" }));

    expect(await findToast(`Scheduled for ${fmtTime(due)}`)).toBeInTheDocument();
    expect(api.called(publishRoute)[0]?.body).toEqual({ scheduled_for: due });
  });

  it("goes back to Release now from Schedule for", async () => {
    renderComposer(draft);
    await composerReady(draft);

    const dialog = await openPublish();
    await userEvent.click(within(dialog).getByRole("radio", { name: /Schedule for/ }));
    await userEvent.click(within(dialog).getByRole("radio", { name: /Release now/ }));

    expect(within(dialog).getByRole("button", { name: "Publish now" })).toBeEnabled();
    expect(dialog.querySelector('input[type="datetime-local"]')).toBeNull();
  });

  it.each([
    [409, "Already published"],
    [422, "Pick the workspaces to release to"],
  ])("keeps the publish dialog open and shows the message when publishing is refused (%i)", async (status, detail) => {
    renderComposer(draft, { routes: { "POST /intel/bulletins/:id/publish": reply(status, { detail }) } });
    await composerReady(draft);

    const dialog = await openPublish();
    await userEvent.click(within(dialog).getByRole("button", { name: "Publish now" }));

    expect(await findToast(detail)).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByTestId("navigated-away")).not.toBeInTheDocument();
  });

  it("closes the publish dialog on Cancel", async () => {
    const { api } = renderComposer(draft);
    await composerReady(draft);

    const dialog = await openPublish();
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.called(publishRoute)).toHaveLength(0);
  });

  it("does not offer Publish to an analyst", async () => {
    renderComposer(draft, { me: analyst });
    await composerReady(draft);

    expect(screen.queryByRole("button", { name: "Publish…" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save draft" })).toBeInTheDocument();
  });
});

describe("Advisory composer: scheduled and published advisories", () => {
  it("keeps a scheduled advisory editable, deletable and publishable", async () => {
    renderComposer(scheduled, { routes: { "PATCH /intel/bulletins/:id": savedFrom(scheduled) } });
    await composerReady(scheduled);

    expect(screen.getByText("scheduled")).toBeInTheDocument();
    expect(
      screen.getByText(`Scheduled for ${fmtTime(scheduled.scheduled_for)}`, { selector: "span" }),
    ).toBeInTheDocument();
    expect(titleBox()).toBeEnabled();
    expect(screen.getByRole("button", { name: "Delete draft" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Publish…" })).toBeEnabled();
  });

  it("shows a published advisory read-only, with where it went and who acknowledged it", async () => {
    renderComposer(published);
    await composerReady(published);

    expect(screen.getByText("published")).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`by ${published.published_by_name!}`))).toBeInTheDocument();
    expect(titleBox()).toBeDisabled();
    expect(screen.queryAllByRole("button", { name: /^(Save draft|Publish…|Delete draft|Add indicator)$/ })).toEqual([]);
    const delivered = screen.getByText("Delivered to").nextElementSibling as HTMLElement;
    expect(
      within(delivered)
        .getAllByRole("listitem")
        .map((li) => li.firstChild?.textContent?.trim()),
    ).toEqual(published.delivered_to!.map((d) => workspaces.find((w) => w.id === d.workspace_id)!.name));
    expect(screen.getByText("No acknowledgements yet.")).toBeInTheDocument();
    expect(screen.queryByText(/Composed from/)).not.toBeInTheDocument();
  });

  it("lists who acknowledged a published advisory", async () => {
    const acked: Bulletin = {
      ...published,
      acknowledged_by: [
        { name: "Mara Okafor", at: "2026-10-02T05:00:00Z" },
        { name: "Sam Reid", at: "2026-10-02T06:00:00Z" },
      ],
    };
    renderComposer(acked);
    await composerReady(acked);

    const list = screen.getByText("Acknowledged by").nextElementSibling as HTMLElement;

    expect(within(list).getByText("Mara Okafor")).toBeInTheDocument();
    expect(within(list).getByText("Sam Reid")).toBeInTheDocument();
  });

  it("names the default noun when the organization has no word for bulletins", () => {
    const blank = { ...analyst, org: { ...analyst.org, labels: { ...analyst.org.labels, bulletin: "" } } };
    renderComposer(null, { me: blank });

    expect(screen.getByRole("heading", { name: "New bulletin" })).toBeInTheDocument();
  });
});

describe("Advisory composer: edits belong to their advisory", () => {
  it("regression: keeps what was typed while the draft was being saved", async () => {
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    const save = savedFrom(draft);
    const { api } = renderComposer(draft, {
      routes: {
        "PATCH /intel/bulletins/:id": async (call: ApiCall) => {
          await held;
          return save(call);
        },
      },
    });
    await composerReady(draft);
    const target = screen.getByDisplayValue(draft.target_class);
    fireEvent.change(target, { target: { value: "Finance" } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    fireEvent.change(target, { target: { value: "Finance departments" } });
    await expect.poll(() => api.called(patchRoute)).toHaveLength(1);
    act(() => release());

    expect(await findToast("Saved")).toBeInTheDocument();
    expect(target).toHaveValue("Finance departments");
    expect(screen.getByRole("button", { name: "Save draft" })).toBeEnabled();
  });

  it("regression: unsaved edits on one draft do not carry over to another draft", async () => {
    const other: Bulletin = { ...draft, id: `${draft.id}_other`, title: "Another advisory", target_class: "Hospitals" };
    const api = mockApi({
      "GET /intel/bulletins/:id": (_c: ApiCall, p: Record<string, string>) => (p.id === other.id ? other : draft),
      "GET /workspaces": workspaces,
      "GET /intel/ttp-reports": [],
      "PATCH /intel/bulletins/:id": savedFrom(other),
    });
    renderPage(
      <>
        <BulletinComposer />
        <Link to={`/bulletins/${other.id}`}>the other advisory</Link>
      </>,
      { me: lead, path: "/bulletins/:bid", url: `/bulletins/${draft.id}` },
    );
    await composerReady(draft);
    fireEvent.change(screen.getByDisplayValue(draft.target_class), { target: { value: "Edited, not saved" } });

    fireEvent.click(screen.getByRole("link", { name: "the other advisory" }));
    await composerReady(other);

    expect(screen.getByDisplayValue("Hospitals")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("Edited, not saved")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save draft" })).toBeDisabled();
    expect(api.called(`PATCH /intel/bulletins/${other.id}`)).toEqual([]);
  });
});
