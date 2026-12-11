import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { emitLive, failOnce, nth, reply } from "../test/render";
import replaySample from "../test/fixtures/api/investigation-replay.json";
import canned from "../test/fixtures/api/intel-canned-questions.json";
import planSample from "../test/fixtures/api/investigation-plan.json";
import { analyst, findToast, lead, never } from "./intelTestKit";
import type { BoardHeader, BoardPlan, BoardPlanQuestion } from "@shared/types";
import { boards, boardWith, cards, closedBoard, header, inv, openReader, ttps } from "./boards/readerTestKit";

const NOTE_URL = `POST /intel/investigations/${inv.id}/cards`;
const MERGE_URL = `POST /intel/investigations/${inv.id}/merge`;
const intelCard = cards.find((c) => c.kind === "intel")!;
const noteCard = cards.find((c) => c.kind === "note")!;
const underReview = ttps.find((t) => t.status === "intel_review")!;
/** Another open board in the same workspace: a merge target, or where a merged board went. */
const otherBoard = boards.find((b) => b.id !== inv.id && b.workspace_id === inv.workspace_id)!;
const repliable = cards.filter((c) => c.kind !== "system").length;
const intelAuthor = intelCard.author_name!;

const composer = () => screen.findByPlaceholderText(/^Post a note as/);
const cardOf = (author: string) => screen.getByText(author, { selector: ".bcard-author" }).closest("article")!;
const stream = () => screen.findByRole("region", { name: "Stream" });
/** The board's title line in the reader's header. */
const readerTitle = () => document.querySelector<HTMLElement>(".reader-head .reader-title");
/** The reader's header (cards have headers too). */
const readerHead = () => within(screen.getByRole("button", { name: "Back" }).closest("header")!);

describe("Intel board reader: the board", () => {
  it("shows a spinner while the board loads", async () => {
    openReader({ "GET /investigations/:id": never });

    expect(await screen.findByText("Loading…")).toBeInTheDocument();
  });

  it("says the investigation was not found, with the API's reason", async () => {
    openReader({ "GET /investigations/:id": reply(404, { detail: "Not found" }) });

    expect(await screen.findByText("Investigation not found")).toBeInTheDocument();
    expect(screen.getByText("Not found")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Stream" })).not.toBeInTheDocument();
  });

  it("shows a load error, not 'Investigation not found', when the board fails for another reason", async () => {
    openReader({ "GET /investigations/:id": reply(500, { detail: "Database unavailable" }) });

    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load this investigation");
    expect(error).toHaveTextContent("Database unavailable");
    expect(screen.queryByText("Investigation not found")).not.toBeInTheDocument();
  });

  it("loads the board again on Try again", async () => {
    const api = openReader({ "GET /investigations/:id": failOnce(header) });
    const error = await screen.findByTestId("load-error");

    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await stream()).toBeInTheDocument();
    expect(api.called(`GET /investigations/${inv.id}`)).toHaveLength(2);
  });

  it("reloads the board's cards when the board publishes a change", async () => {
    const api = openReader();
    await stream();
    const loads = api.called(`GET /investigations/${inv.id}/cards`).length;

    await waitFor(() => emitLive(`inv:${inv.id}`, "card"));

    await waitFor(() => expect(api.called(`GET /investigations/${inv.id}/cards`).length).toBeGreaterThan(loads));
  });

  it("shows the board's title, workspace, opener, members and hypothesis", async () => {
    openReader();

    await screen.findByText(inv.title);
    const head = readerHead();
    expect(head.getByText(`#${inv.number}`)).toBeInTheDocument();
    expect(head.getByText(header.workspace!.name)).toBeInTheDocument();
    expect(head.getByText(inv.status.label)).toBeInTheDocument();
    expect(head.getByText(new RegExp(`^opened .* by ${header.opened_by_name!}$`))).toBeInTheDocument();
    expect(head.getByText(`· ${header.members.map((m) => m.name).join(", ")}`)).toBeInTheDocument();
    expect(within(await stream()).getByText("Hypothesis").parentElement).toHaveTextContent(header.hypothesis!.text);
  });

  it("leaves out the opener, the members and the hypothesis when the board has none", async () => {
    openReader({ "GET /investigations/:id": boardWith({}, { opened_by_name: null, members: [], hypothesis: null }) });

    await screen.findByText(inv.title);
    const head = readerHead();
    expect(head.getByText(/^opened /)).not.toHaveTextContent(" by ");
    expect(head.queryByText(new RegExp(header.members.map((m) => m.name).join(", ")))).not.toBeInTheDocument();
    expect(within(await stream()).queryByText("Hypothesis")).not.toBeInTheDocument();
  });

  it("opens the team's mind map, read-only, from the header", async () => {
    openReader();
    const mindMap = await screen.findByRole("link", { name: "Mind map" });
    expect(mindMap).toHaveAttribute("href", `/w/${header.workspace!.id}/mindmap`);

    fireEvent.click(mindMap);

    expect(await screen.findByTestId("navigated-away")).toBeInTheDocument();
  });

  it("offers no mind map when the board's header names no workspace", async () => {
    openReader({ "GET /investigations/:id": boardWith({}, { workspace: null }) });

    await screen.findByText(inv.title);
    expect(readerHead().queryByRole("link", { name: "Mind map" })).not.toBeInTheDocument();
    expect(readerHead().getByRole("button", { name: "Replay" })).toBeInTheDocument();
  });

  it("points a merged board to where it went, with no merge and no note composer", async () => {
    openReader({
      "GET /investigations/:id": boardWith({
        raw_status: "merged",
        status: { code: "merged", label: "Merged", stage: null },
        merged_into_id: otherBoard.id,
      }),
    });

    expect(await screen.findByRole("link", { name: "another investigation" })).toHaveAttribute(
      "href",
      `/b/${otherBoard.id}`,
    );
    expect(screen.queryByRole("button", { name: "Merge as duplicate" })).not.toBeInTheDocument();
    await screen.findByText(intelAuthor);
    expect(screen.queryByPlaceholderText(/^Post a note as/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reply in thread" })).not.toBeInTheDocument();
  });

  it("takes no notes on a closed board, but it can still be merged", async () => {
    openReader({ "GET /investigations/:id": closedBoard });

    await screen.findByText(intelAuthor);
    expect(screen.queryByPlaceholderText(/^Post a note as/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reply in thread" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Merged into/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Merge as duplicate" })).toBeEnabled();
  });
});

describe("Intel board reader: the card stream", () => {
  it("shows the board's cards, each but the system notices with a reply button", async () => {
    openReader();

    await screen.findByText(intelAuthor);
    expect(cardOf(intelAuthor)).toHaveTextContent(intelCard.body);
    expect(screen.getAllByRole("button", { name: "Reply in thread" })).toHaveLength(repliable);
  });

  it("quotes the card a reply answers and shows the report a card is anchored to", async () => {
    const anchoredReply = { ...intelCard, reply_to_id: noteCard.id, ttp_report_id: underReview.id };
    openReader({ "GET /investigations/:id/cards": cards.map((c) => (c.id === intelCard.id ? anchoredReply : c)) });

    await screen.findByText(intelAuthor);
    const card = within(cardOf(intelAuthor));
    expect(card.getByText(`↪ ${noteCard.author_name}: ${noteCard.body}`)).toBeInTheDocument();
    expect(card.getByText(underReview.key)).toBeInTheDocument();
  });

  it("says the board is empty when it has no cards", async () => {
    openReader({ "GET /investigations/:id/cards": [] });

    expect(await within(await stream()).findByText("The board is empty")).toBeInTheDocument();
  });

  it("shows a spinner in the stream while the cards load", async () => {
    openReader({ "GET /investigations/:id/cards": never });

    await screen.findByText(inv.title);
    expect(within(await stream()).getByText("Loading…")).toBeInTheDocument();
  });

  it("shows a load error with a retry when the cards fail to load", async () => {
    const api = openReader({ "GET /investigations/:id/cards": reply(500, { detail: "Server error" }) });

    const error = await within(await stream()).findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the board's cards");
    expect(error).toHaveTextContent("Server error");

    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    await expect.poll(() => api.called(`GET /investigations/${inv.id}/cards`)).toHaveLength(2);
  });
});

describe("Intel board reader: posting a note", () => {
  it("posts a trimmed note anchored to the chosen TTP report, then clears the box", async () => {
    const api = openReader({ [NOTE_URL]: {} });
    const box = await composer();

    fireEvent.change(box, { target: { value: "  Any lateral movement after FS-01?  " } });
    fireEvent.change(await screen.findByRole("combobox", { name: "Anchor to a TTP report" }), {
      target: { value: underReview.id },
    });
    fireEvent.click(screen.getByRole("button", { name: "Post" }));

    await expect.poll(() => api.called(NOTE_URL)).toHaveLength(1);
    expect(api.called(NOTE_URL)[0]?.body).toEqual({
      body: "Any lateral movement after FS-01?",
      reply_to_id: null,
      ttp_report_id: underReview.id,
    });
    expect(await findToast(`Posted to the board as ${lead.org.labels.intel_cell}`)).toBeInTheDocument();
    expect(box).toHaveValue("");
  });

  it("offers every report on the board as an anchor, and none", async () => {
    openReader();

    const anchor = await screen.findByRole("combobox", { name: "Anchor to a TTP report" });
    expect(
      within(anchor)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Not on a report", ...ttps.map((t) => `On ${t.key}`)]);
  });

  it("offers no anchor when the board has no TTP reports", async () => {
    openReader({ "GET /investigations/:id/ttp-reports": [] });

    await composer();
    await screen.findByText("No TTP reports on this board yet");
    expect(screen.queryByRole("combobox", { name: "Anchor to a TTP report" })).not.toBeInTheDocument();
  });

  it("names the poster with the organization's label for the Intel cell", async () => {
    openReader({}, analyst);

    expect(await screen.findByPlaceholderText(/^Post a note as Intel cell: a question/)).toBeInTheDocument();
  });

  it.each([
    ["Ctrl", { ctrlKey: true }],
    ["Cmd", { metaKey: true }],
  ])("replies in a thread with %s+Enter, then drops the reply", async (_key, mod) => {
    const api = openReader({ [NOTE_URL]: {} });
    await screen.findByText(intelAuthor);

    fireEvent.click(within(cardOf(intelAuthor)).getByRole("button", { name: "Reply in thread" }));

    const box = await composer();
    expect(screen.getByText(`Replying to ${intelAuthor}:`)).toBeInTheDocument();
    expect(box).toHaveFocus();

    fireEvent.change(box, { target: { value: "Checked: no other workstation." } });
    fireEvent.keyDown(box, { key: "Enter", ...mod });

    await expect.poll(() => api.called(NOTE_URL)).toHaveLength(1);
    expect(api.called(NOTE_URL)[0]?.body).toEqual({
      body: "Checked: no other workstation.",
      reply_to_id: intelCard.id,
      ttp_report_id: null,
    });
    await waitFor(() => expect(screen.queryByText(/^Replying to/)).not.toBeInTheDocument());
  });

  it("drops the reply when it is cancelled", async () => {
    openReader();
    await screen.findByText(intelAuthor);
    fireEvent.click(within(cardOf(intelAuthor)).getByRole("button", { name: "Reply in thread" }));

    fireEvent.click(await screen.findByRole("button", { name: "Cancel reply" }));

    expect(screen.queryByText(/^Replying to/)).not.toBeInTheDocument();
  });

  it("does not post an empty note", async () => {
    const api = openReader({ [NOTE_URL]: {} });
    const box = await composer();
    fireEvent.change(box, { target: { value: "   " } });

    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });

    expect(screen.getByRole("button", { name: "Post" })).toBeDisabled();
    expect(api.called(NOTE_URL)).toEqual([]);
  });

  it("does not post on Enter alone", async () => {
    const api = openReader({ [NOTE_URL]: {} });
    const box = await composer();
    fireEvent.change(box, { target: { value: "A pivot" } });

    fireEvent.keyDown(box, { key: "Enter" });

    expect(api.called(NOTE_URL)).toEqual([]);
    expect(box).toHaveValue("A pivot");
  });

  it("keeps the note and shows why when the post is refused", async () => {
    const api = openReader({ [NOTE_URL]: reply(409, { detail: "The board is closed" }) });
    const box = await composer();
    fireEvent.change(box, { target: { value: "Any lateral movement?" } });

    fireEvent.click(screen.getByRole("button", { name: "Post" }));

    expect(await findToast("The board is closed")).toBeInTheDocument();
    expect(api.called(NOTE_URL)).toHaveLength(1);
    expect(box).toHaveValue("Any lateral movement?");
    expect(screen.getByRole("button", { name: "Post" })).toBeEnabled();
  });

  it.each([
    ["an empty box", "", nth(canned, 0).text],
    ["a note being written", "Good catch.  ", `Good catch.\n${nth(canned, 0).text}`],
  ])("inserts a canned question into %s on a new line", async (_case, before, after) => {
    openReader();
    const box = await composer();
    fireEvent.change(box, { target: { value: before } });
    fireEvent.click(screen.getByRole("button", { name: "Canned questions" }));

    fireEvent.click(await screen.findByRole("button", { name: nth(canned, 0).text }));

    expect(box).toHaveValue(after);
    expect(box).toHaveFocus();
    expect(screen.queryByRole("button", { name: nth(canned, 1).text })).not.toBeInTheDocument();
  });

  it("says there are no canned questions yet", async () => {
    openReader({ "GET /intel/canned-questions": [] });
    await composer();

    fireEvent.click(screen.getByRole("button", { name: "Canned questions" }));

    expect(await screen.findByText("No canned questions yet (Libraries).")).toBeInTheDocument();
  });

  it("opens the canned questions fixed to the window, so they can open above the composer (regression: they opened down, past the window's bottom)", async () => {
    openReader({ "GET /intel/canned-questions": [] });
    await composer();

    fireEvent.click(screen.getByRole("button", { name: "Canned questions" }));

    const empty = await screen.findByText("No canned questions yet (Libraries).");
    expect(empty.closest(".menu")).toHaveClass("menu-fixed");
  });

  it("says the canned questions failed to load, not that there are none", async () => {
    openReader({ "GET /intel/canned-questions": reply(500, { detail: "Server error" }) });
    await composer();

    fireEvent.click(screen.getByRole("button", { name: "Canned questions" }));

    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the canned questions");
    expect(error).toHaveTextContent("Server error");
    expect(screen.queryByText("No canned questions yet (Libraries).")).not.toBeInTheDocument();
  });

  it("loads the canned questions again on Try again", async () => {
    const api = openReader({ "GET /intel/canned-questions": failOnce(canned) });
    await composer();
    fireEvent.click(screen.getByRole("button", { name: "Canned questions" }));
    const error = await screen.findByTestId("load-error");

    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("button", { name: nth(canned, 0).text })).toBeInTheDocument();
    expect(api.called("GET /intel/canned-questions")).toHaveLength(2);
  });
});

describe("Intel board reader: merge as a duplicate", () => {
  const boardsWithMerged = boards.map((b) =>
    b.id !== inv.id && b.id !== otherBoard.id ? { ...b, raw_status: "merged" as const } : b,
  );

  async function openMerge(over: Record<string, unknown> = {}) {
    const api = openReader({ "GET /intel/investigations": boardsWithMerged, ...over });
    fireEvent.click(await screen.findByRole("button", { name: "Merge as duplicate" }));
    const dialog = screen.getByRole("dialog");
    await within(dialog).findByRole("option", { name: new RegExp(otherBoard.title.slice(0, 20)) });
    return { api, dialog };
  }

  it("offers the workspace's other boards that are not merged", async () => {
    const { api, dialog } = await openMerge();

    expect(
      within(dialog)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Choose…", `#${otherBoard.number} ${otherBoard.title} (${otherBoard.status.label})`]);
    expect(nth(api.called("GET /intel/investigations"), 0).query.get("workspace_id")).toBe(inv.workspace_id);
  });

  it("names the board picker by its field's label (regression: the label was not tied to the picker)", async () => {
    const { dialog } = await openMerge();

    expect(within(dialog).getByLabelText("Surviving board (same workspace)")).toBe(
      within(dialog).getByRole("combobox"),
    );
  });

  it("merges into the chosen board with the note, then opens that board", async () => {
    const { api, dialog } = await openMerge({ [MERGE_URL]: { ok: true } });
    const merge = within(dialog).getByRole("button", { name: "Merge into selected" });
    expect(merge).toBeDisabled();

    fireEvent.change(within(dialog).getByRole("combobox"), { target: { value: otherBoard.id } });
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Same beacon" } });
    fireEvent.click(merge);

    await expect.poll(() => api.called(MERGE_URL)).toHaveLength(1);
    expect(api.called(MERGE_URL)[0]?.body).toEqual({ into_id: otherBoard.id, note: "Same beacon" });
    expect(
      await findToast("Merged; cards, evidence, and TTP reports moved to the surviving board"),
    ).toBeInTheDocument();
    await expect.poll(() => api.called(`GET /investigations/${otherBoard.id}`)).toHaveLength(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps the dialog open and shows why when the merge is refused", async () => {
    const { api, dialog } = await openMerge({ [MERGE_URL]: reply(409, { detail: "Already merged" }) });

    fireEvent.change(within(dialog).getByRole("combobox"), { target: { value: otherBoard.id } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Merge into selected" }));

    expect(await findToast("Already merged")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Merge into selected" })).toBeEnabled();
    expect(api.called(`GET /investigations/${otherBoard.id}`)).toEqual([]);
  });

  it("goes back from the surviving board to the merged one", async () => {
    const survivor = boardWith({ id: otherBoard.id, number: otherBoard.number, title: otherBoard.title });
    const { dialog } = await openMerge({
      [MERGE_URL]: { ok: true },
      "GET /investigations/:id": (_call: unknown, p: Record<string, string>) =>
        p.id === otherBoard.id ? survivor : header,
      // the boards' streams are not what this test reads: empty ones keep the two full renders fast
      "GET /investigations/:id/cards": [],
    });

    fireEvent.change(within(dialog).getByRole("combobox"), { target: { value: otherBoard.id } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Merge into selected" }));
    // the title line, read directly: a role query over two whole boards, polled, is what made this slow
    await waitFor(() => expect(readerTitle()).toHaveTextContent(otherBoard.title));

    fireEvent.click(screen.getByLabelText("Back"));

    await waitFor(() => expect(readerTitle()).toHaveTextContent(inv.title));
  });

  it("shows a load error in place of the surviving board when the workspace's boards fail to load", async () => {
    openReader({ "GET /intel/investigations": reply(500, { detail: "Server error" }) });
    fireEvent.click(await screen.findByRole("button", { name: "Merge as duplicate" }));
    const dialog = screen.getByRole("dialog");

    const error = await within(dialog).findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the workspace's boards");
    expect(error).toHaveTextContent("Server error");
    expect(within(dialog).queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("loads the workspace's boards again on Try again", async () => {
    const api = openReader({ "GET /intel/investigations": failOnce(boardsWithMerged) });
    fireEvent.click(await screen.findByRole("button", { name: "Merge as duplicate" }));
    const dialog = screen.getByRole("dialog");
    const error = await within(dialog).findByTestId("load-error");

    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(
      await within(dialog).findByRole("option", {
        name: `#${otherBoard.number} ${otherBoard.title} (${otherBoard.status.label})`,
      }),
    ).toBeInTheDocument();
    expect(api.called("GET /intel/investigations")).toHaveLength(2);
  });

  it("closes without merging on Cancel", async () => {
    const { api, dialog } = await openMerge({ [MERGE_URL]: { ok: true } });

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.called(MERGE_URL)).toEqual([]);
  });
});

describe("Intel board reader: replay", () => {
  const replayDialog = `Replay: #${inv.number} ${inv.title}`;

  it("shows why the board's replay could not be compiled", async () => {
    openReader({ "GET /investigations/:id/replay": reply(500, { detail: "The replay could not be compiled" }) });

    fireEvent.click(await screen.findByRole("button", { name: "Replay" }));

    const overlay = screen.getByRole("dialog", { name: replayDialog });
    expect(await within(overlay).findByText("The replay could not be compiled")).toBeInTheDocument();
  });

  it("says there is nothing to replay on a board without events, and closes", async () => {
    const api = openReader({ "GET /investigations/:id/replay": { ...replaySample, steps: [] } });

    fireEvent.click(await screen.findByRole("button", { name: "Replay" }));

    const overlay = screen.getByRole("dialog", { name: replayDialog });
    expect(await within(overlay).findByText("No events to replay yet.")).toBeInTheDocument();
    expect(api.called(`GET /investigations/${inv.id}/replay`)).toHaveLength(1);

    fireEvent.click(within(overlay).getByRole("button", { name: "Close" }));

    expect(screen.queryByRole("dialog", { name: replayDialog })).not.toBeInTheDocument();
  });
});

describe("Intel board reader: moving to another board", () => {
  it("regression: a note on the next board neither replies to a card nor anchors to a report of the last one", async () => {
    const link: BoardHeader["links"][number] = {
      id: 1,
      relation: "related_to",
      direction: "out",
      note: "",
      created_by_kind: "user",
      other: { id: otherBoard.id, number: otherBoard.number, title: otherBoard.title, status: "open" },
    };
    const boardA = boardWith({}, { links: [link] });
    const boardB = boardWith({ id: otherBoard.id, number: otherBoard.number, title: otherBoard.title }, { links: [] });
    const onB = (p: Record<string, string>) => p.id === otherBoard.id;
    const api = openReader({
      "GET /investigations/:id": (_c: unknown, p: Record<string, string>) => (onB(p) ? boardB : boardA),
      "GET /investigations/:id/ttp-reports": (_c: unknown, p: Record<string, string>) => (onB(p) ? [] : ttps),
      "GET /investigations/:id/cards": (_c: unknown, p: Record<string, string>) => (onB(p) ? [] : cards),
      [`POST /intel/investigations/${otherBoard.id}/cards`]: {},
    });
    await composer();
    fireEvent.change(screen.getByRole("combobox", { name: "Anchor to a TTP report" }), {
      target: { value: underReview.id },
    });
    fireEvent.click(within(cardOf(intelAuthor)).getByRole("button", { name: "Reply in thread" }));
    expect(screen.getByText(/^Replying to/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Summary" }));
    fireEvent.click(await screen.findByRole("link", { name: `#${otherBoard.number} ${otherBoard.title}` }));
    await waitFor(() => expect(readerTitle()).toHaveTextContent(otherBoard.title));
    const box = await composer();

    expect(screen.queryByText(/^Replying to/)).not.toBeInTheDocument();
    fireEvent.change(box, { target: { value: "Same beacon here?" } });
    fireEvent.click(screen.getByRole("button", { name: "Post" }));
    await expect.poll(() => api.called(`POST /intel/investigations/${otherBoard.id}/cards`)).toHaveLength(1);
    expect(api.called(`POST /intel/investigations/${otherBoard.id}/cards`)[0]?.body).toEqual({
      body: "Same beacon here?",
      reply_to_id: null,
      ttp_report_id: null,
    });
  });

  it("regression: keeps what was typed after Post while the note was being posted", async () => {
    let release = (): void => undefined;
    const api = openReader({
      [NOTE_URL]: () => new Promise((resolve) => (release = () => resolve({}))),
    });
    const box = await composer();
    fireEvent.change(box, { target: { value: "First question" } });
    fireEvent.click(screen.getByRole("button", { name: "Post" }));
    fireEvent.change(box, { target: { value: "First question\nand a second thought" } });
    release();

    await expect.poll(() => api.called(NOTE_URL)).toHaveLength(1);
    await waitFor(() => expect(box).toHaveValue("and a second thought"));
    expect(nth(api.called(NOTE_URL), 0).body).toEqual(expect.objectContaining({ body: "First question" }));
  });
});

describe("Intel board reader: the questions on the team's plan it serves", () => {
  // it works none of their technical questions, or unlinking one would ask first (BoardPlan.test.tsx)
  const recorded = planSample as unknown as BoardPlan;
  const plan: BoardPlan = { ...recorded, questions: recorded.questions.map((q) => ({ ...q, worked_rows: [] })) };
  const [first, second] = plan.questions as [BoardPlanQuestion, BoardPlanQuestion];
  const planUrl = `PUT /investigations/${inv.id}/plan`;

  it("names one under the header, as a link to its page", async () => {
    openReader();

    const link = await screen.findByRole("link", { name: first.text });
    expect(link).toHaveAttribute("href", `/plan/${inv.workspace_id}/${first.id}`);
  });

  it("shows all of them in the Summary tab, where the Intel cell unlinks one", async () => {
    let now = plan;
    const api = openReader({
      "GET /investigations/:id/plan": () => now,
      "PUT /investigations/:id/plan": () => {
        now = { ...plan, questions: plan.questions.filter((q) => q !== second) };
        return now;
      },
    });
    const shown: string[] = [];
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
      shown.push(this.id);
    });
    fireEvent.click(await screen.findByRole("button", { name: `and ${plan.questions.length - 1} more` }));
    await waitFor(() => expect(shown).toEqual(["board-plan"])); // the tab is long, and below the stream on a small window

    const list = await screen.findByRole("list", { name: "Questions on the plan this investigation serves" });
    expect(screen.getByRole("button", { name: "Link a question" })).toBeInTheDocument();
    const row = within(list).getByRole("link", { name: second.text }).closest("li")!;
    fireEvent.click(within(row).getByRole("button", { name: "Unlink the question" }));

    await waitFor(() => expect(within(list).queryByRole("link", { name: second.text })).not.toBeInTheDocument());
    expect(api.called(planUrl).map((c) => c.body)).toEqual([{ add: [], remove: [second.id] }]);
  });

  it("says so when the board serves none", async () => {
    openReader({ "GET /investigations/:id/plan": { questions: [], links: true } });
    fireEvent.click(await screen.findByRole("tab", { name: "Summary" }));

    expect(await screen.findByText(/serves no question on the plan yet/)).toBeInTheDocument();
    expect(document.querySelector(".plan-board-line")).toBeNull();
  });
});
