import { describe, expect, it, vi } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { held } from "../../../test/held";
import { latestToast, mockApi, nth, reply } from "../../../test/render";
import { EvidenceTab } from "./EvidenceTab";
import { closedPerms, readerPerms, recordedBoard, renderInBoard } from "../boardTestKit";
import recordedEvidence from "../../../test/fixtures/api/investigation-evidence.json";
import type { Evidence } from "@shared/types";

const evidence = recordedEvidence as unknown as Evidence[];
const first = nth(evidence, 0);
const hidden = evidence.find((e) => !e.management_visible)!;
const mgmtPerms = { ...recordedBoard.permissions, can_mark_management_visible: true };

function routes(list: unknown = evidence, extra: Record<string, unknown> = {}) {
  return mockApi({
    "GET /investigations/:id/evidence": list,
    "PATCH /evidence/:id": first,
    ...extra,
  });
}

function renderTab(o: Parameters<typeof renderInBoard>[1] = {}) {
  const onUpload = vi.fn();
  const onFindings = vi.fn();
  return { ...renderInBoard(<EvidenceTab onUpload={onUpload} onFindings={onFindings} />, o), onUpload, onFindings };
}

/** The row of `e`, found by its number in `list` (the list the API returned). */
async function findRow(e: Evidence, list: Evidence[] = evidence): Promise<HTMLElement> {
  return (await screen.findByRole("button", { name: `E${list.indexOf(e) + 1}` })).closest("li") as HTMLElement;
}

function patched(api: ReturnType<typeof routes>, e: Evidence) {
  return api.called(`PATCH /evidence/${e.id}`).map((c) => c.body);
}

describe("Evidence tab: the list", () => {
  it("shows a spinner while the evidence loads", () => {
    routes();
    renderTab();

    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("says what evidence is and how it arrives when there is none", async () => {
    routes([]);
    renderTab();

    const empty = (await screen.findByText("No evidence yet")).closest<HTMLElement>(".empty")!;
    expect(empty).toHaveTextContent("Evidence: a file or text kept exactly as it arrived");
    expect(empty).toHaveTextContent("Add findings keeps what you paste as evidence too");
    expect(within(empty).getByRole("button", { name: "Evidence" })).toHaveClass("term");
  });

  it("offers Add findings and Attach a file to the team when there is none", async () => {
    routes([]);
    const { onFindings, onUpload } = renderTab();

    await userEvent.click(await screen.findByRole("button", { name: "Add findings" }));
    await userEvent.click(screen.getByRole("button", { name: "Attach a file" }));

    expect(onFindings).toHaveBeenCalledTimes(1);
    expect(onUpload).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["on a closed board", closedPerms()],
    ["to a reader outside the team", readerPerms({ can_post: true })],
  ])("offers neither Add findings nor Attach a file %s", async (_who, perms) => {
    routes([]);
    renderTab({ perms });

    const empty = (await screen.findByText("No evidence yet")).closest<HTMLElement>(".empty")!;

    expect(screen.queryByRole("button", { name: "Add findings" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Attach a file" })).not.toBeInTheDocument();
    expect(empty.querySelector(".empty-action")).toBeNull();
  });

  it("numbers the items in upload order, and a number shows the card it came from", async () => {
    routes();
    const { ctx } = renderTab();

    await userEvent.click(await screen.findByRole("button", { name: `E${evidence.length}` }));

    expect(ctx.focusCard).toHaveBeenCalledWith(nth(evidence, -1).card_id);
  });

  it("lets the team upload a file", async () => {
    routes();
    const { onUpload } = renderTab();

    await userEvent.click(screen.getByRole("button", { name: /^Upload/ }));

    expect(onUpload).toHaveBeenCalledTimes(1);
  });

  it("offers a reader no Upload", async () => {
    routes();
    renderTab({ perms: { ...closedPerms(), team: false } });

    await findRow(first);

    expect(screen.queryByRole("button", { name: /^Upload/ })).not.toBeInTheDocument();
  });

  it.each([
    [["event:a", "event:b", "ttp_report:c"], "2 events · 1 TTP report"],
    [["observable:a"], "1 observable"],
  ])("says what relies on an item (%j)", async (refs, words) => {
    const item = { ...first, referenced_by: refs };
    routes([item]);
    renderTab();

    expect(await screen.findByText(words)).toHaveAttribute("title", "What relies on it");
  });

  it("flags an item nothing relies on", async () => {
    routes([{ ...first, referenced_by: [] }]);
    renderTab();

    expect(await screen.findByText("unreferenced")).toBeInTheDocument();
  });

  it("shows a screenshot as a thumbnail that opens the image", async () => {
    const shot = { ...first, kind: "image" as const, evidence_type: "screenshot", filename: "beacon.png" };
    routes([shot]);
    renderTab();

    const link = (await findRow(shot, [shot])).querySelector("a");

    expect(link).toHaveAttribute("href", expect.stringContaining(shot.id));
    expect(screen.getByPlaceholderText("Caption: what to look at")).toBeInTheDocument();
  });

  it("shows a tombstoned item without its file, controls, or fields", async () => {
    const gone = { ...first, kind: "image" as const, tombstoned: true };
    routes([gone]);
    renderTab();
    const row = await findRow(gone, [gone]);

    expect(within(row).getByText("tombstoned")).toBeInTheDocument();
    expect(row.querySelector("a")).toBeNull();
    expect(within(row).queryByRole("button", { name: "Download" })).not.toBeInTheDocument();
    expect(within(row).queryByRole("textbox", { name: "Caption" })).not.toBeInTheDocument();
    expect(within(row).getByText(gone.caption)).toBeInTheDocument();
  });

  it("names an uncaptioned item by its file name, or by the start of its text", async () => {
    const file = { ...first, id: "ev_file", caption: "", filename: "proxy.log" };
    const text = { ...first, id: "ev_text", caption: "", filename: null };
    routes([file, text]);
    renderTab({ perms: closedPerms() });

    expect(await screen.findByText("proxy.log")).toBeInTheDocument();
    expect(screen.getByText((first.text ?? "").slice(0, 80))).toBeInTheDocument();
  });
});

describe("Evidence tab: changing an item", () => {
  it("saves a new caption when the field loses focus", async () => {
    const api = routes();
    const { ctx } = renderTab();
    const caption = within(await findRow(first)).getByRole("textbox", { name: "Caption" });

    await userEvent.clear(caption);
    await userEvent.type(caption, "Mail log{Enter}");

    await waitFor(() => expect(patched(api, first)).toEqual([{ caption: "Mail log" }]));
    expect(ctx.changed).toHaveBeenCalled();
  });

  it("keeps a caption being typed when a refresh brings someone else's (regression W2-FA class: the box was replaced)", async () => {
    let stored = first.caption;
    const api = routes(() => evidence.map((e) => (e.id === first.id ? { ...e, caption: stored } : e)));
    const { client } = renderTab();
    const caption = within(await findRow(first)).getByRole("textbox", { name: "Caption" });
    await userEvent.clear(caption);
    await userEvent.type(caption, "Mail log from the gateway");

    stored = "Someone else's caption"; // a live refresh while the box still has the focus
    await act(() => client.invalidateQueries({ queryKey: ["evidence"] }));
    await act(() => new Promise((r) => setTimeout(r, 0))); // the refresh reaches the screen

    expect(caption).toHaveValue("Mail log from the gateway");
    expect(caption).toHaveFocus();
    await userEvent.tab();
    await waitFor(() => expect(patched(api, first)).toEqual([{ caption: "Mail log from the gateway" }]));
  });

  it("shows a caption someone else saved when nothing is being typed in it", async () => {
    let stored = first.caption;
    routes(() => evidence.map((e) => (e.id === first.id ? { ...e, caption: stored } : e)));
    const { client } = renderTab();
    const caption = within(await findRow(first)).getByRole("textbox", { name: "Caption" });

    stored = "Someone else's caption";
    await act(() => client.invalidateQueries({ queryKey: ["evidence"] }));

    await waitFor(() => expect(caption).toHaveValue("Someone else's caption"));
  });

  it("saves nothing when the caption did not change", async () => {
    const api = routes();
    renderTab();
    const caption = within(await findRow(first)).getByRole("textbox", { name: "Caption" });

    await userEvent.click(caption);
    await userEvent.tab();

    expect(patched(api, first)).toEqual([]);
  });

  it("changes the evidence type", async () => {
    const api = routes();
    renderTab();

    await userEvent.selectOptions(
      within(await findRow(first)).getByRole("combobox", { name: "Evidence type" }),
      "pcap",
    );

    await waitFor(() => expect(patched(api, first)).toEqual([{ evidence_type: "pcap" }]));
  });

  it("toasts a refused change", async () => {
    routes(evidence, { "PATCH /evidence/:id": reply(409, { detail: "Evidence on a closed board is frozen" }) });
    const { ctx } = renderTab();

    await userEvent.selectOptions(
      within(await findRow(first)).getByRole("combobox", { name: "Evidence type" }),
      "pcap",
    );

    await waitFor(() => expect(latestToast()).toHaveTextContent("Evidence on a closed board is frozen"));
    expect(ctx.changed).not.toHaveBeenCalled();
  });

  it("lets a lead mark an item management-visible", async () => {
    const api = routes();
    renderTab({ perms: mgmtPerms });

    await userEvent.click(within(await findRow(hidden)).getByRole("checkbox", { name: "mgmt" }));

    await waitFor(() => expect(patched(api, hidden)).toEqual([{ management_visible: true }]));
  });

  it("offers no management-visible mark without the right to set it", async () => {
    routes();
    renderTab();

    expect(within(await findRow(first)).queryByRole("checkbox", { name: "mgmt" })).not.toBeInTheDocument();
    expect(within(await findRow(first)).getByText("management-visible")).toBeInTheDocument();
  });

  it("keeps Download, mgmt and Tombstone on a closed board, where the caption and type are read-only", async () => {
    routes();
    renderTab({ perms: { ...closedPerms(), can_mark_management_visible: true, can_tombstone: true } });

    const row = await findRow(first);

    expect(within(row).getByRole("button", { name: "Download" })).toBeEnabled();
    expect(within(row).getByRole("checkbox", { name: "mgmt" })).toBeEnabled();
    expect(within(row).getByRole("button", { name: "Tombstone" })).toBeEnabled();
    expect(within(row).queryByRole("textbox", { name: "Caption" })).not.toBeInTheDocument();
    expect(within(row).queryByRole("combobox", { name: "Evidence type" })).not.toBeInTheDocument();
  });

  it("downloads an item", async () => {
    const api = routes(evidence, { "GET /evidence/:id/download": first.text });
    const save = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined); // jsdom cannot navigate
    renderTab();

    await userEvent.click(within(await findRow(first)).getByRole("button", { name: "Download" }));

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(api.called(`GET /evidence/${first.id}/download`)).toHaveLength(1);
  });

  it("toasts a refused download", async () => {
    routes(evidence, {
      "GET /evidence/:id/download": reply(403, { detail: "Your clearance is below the item's TLP" }),
    });
    renderTab();

    await userEvent.click(within(await findRow(first)).getByRole("button", { name: "Download" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Your clearance is below the item's TLP"));
  });

  it("tombstones an item with a reason, and refreshes the board", async () => {
    const api = routes(evidence, { "POST /evidence/:id/tombstone": {} });
    const { ctx } = renderTab();
    await userEvent.click(within(await findRow(first)).getByRole("button", { name: "Tombstone" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(`${first.sha256.slice(0, 16)}…`)).toBeInTheDocument();
    await userEvent.type(within(dialog).getByRole("textbox"), "Contains a customer's personal data");

    await userEvent.click(within(dialog).getByRole("button", { name: "Tombstone" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.called(`POST /evidence/${first.id}/tombstone`).map((c) => c.body)).toEqual([
      { reason: "Contains a customer's personal data" },
    ]);
    expect(ctx.changed).toHaveBeenCalled();
  });

  it("needs a reason to tombstone", async () => {
    routes();
    renderTab();
    await userEvent.click(within(await findRow(first)).getByRole("button", { name: "Tombstone" }));
    const dialog = screen.getByRole("dialog");

    await userEvent.type(within(dialog).getByRole("textbox"), "   ");

    expect(within(dialog).getByRole("button", { name: "Tombstone" })).toBeDisabled();
  });
});

describe("Evidence tab: quick changes", () => {
  it("sends evidence-type changes one at a time, the last choice last (regression: they could land out of order)", async () => {
    const patch = held(first);
    const api = routes(evidence, { "PATCH /evidence/:id": patch.handler });
    renderTab();
    const select = within(await findRow(first)).getByRole("combobox", { name: "Evidence type" });

    await userEvent.selectOptions(select, "pcap");
    await userEvent.selectOptions(select, "edr");
    await userEvent.selectOptions(select, "email");

    expect(patched(api, first)).toEqual([{ evidence_type: "pcap" }]);
    expect(select).toHaveValue("email");
    patch.release(0);
    await waitFor(() => expect(patched(api, first)).toEqual([{ evidence_type: "pcap" }, { evidence_type: "email" }]));
    patch.release(1);
  });

  it("sends management-visible changes one at a time, the last choice last (regression: they could land out of order)", async () => {
    const patch = held(hidden);
    const api = routes(evidence, { "PATCH /evidence/:id": patch.handler });
    renderTab({ perms: mgmtPerms });
    const box = within(await findRow(hidden)).getByRole("checkbox", { name: "mgmt" });

    await userEvent.click(box);
    await userEvent.click(box);

    expect(patched(api, hidden)).toEqual([{ management_visible: true }]);
    expect(box).not.toBeChecked();
    patch.release(0);
    await waitFor(() =>
      expect(patched(api, hidden)).toEqual([{ management_visible: true }, { management_visible: false }]),
    );
    patch.release(1);
  });
});
