import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { BoardHeader, TtpCounts } from "@shared/types";
import { reply } from "../../../test/render";
import { FakeEventSource } from "../../../test/setup";
import adjacent from "../../../test/fixtures/api/investigation-adjacent.json";
import { archivedBoard, me, recordedBoard } from "../boardTestKit";
import {
  BOARD_URL,
  boardLoaded,
  boardWith,
  card,
  closedBoard,
  giveLayout,
  inv,
  mergedBoard,
  mockBoard,
  openBoard,
  readOnlyBoard,
} from "./pageTestKit";

const other = adjacent[0]!.investigation;
const otherBoard = boardWith({ investigation: { id: other.id, number: other.number, title: other.title } });
const [alice, lee] = recordedBoard.members as [BoardHeader["members"][number], BoardHeader["members"][number]];
const VISITOR = { user_id: "usr_intel_ivy", name: "Ivy Chen", card_id: null };

/** A notice that another open board shares a system with this one. */
const notice = card({
  id: "crd_deconfliction",
  kind: "system",
  author_role: "system",
  body: `Shares a system with #${other.number} ${other.title}`,
  meta: { type: "deconfliction", match_id: other.id, match_number: other.number, match_title: other.title },
});

/** Each board answers for itself. */
const byId = (_c: unknown, p: Record<string, string>): BoardHeader => (p.id === other.id ? otherBoard : recordedBoard);

function head(): HTMLElement {
  return document.querySelector<HTMLElement>(".board-head")!;
}

function liveMessage(m: Record<string, unknown>): void {
  act(() => FakeEventSource.instances.at(-1)!.emit("message", m));
}

/** Longer than the live refetch's debounce (150 ms): a refetch a message caused has started by then. */
const QUIET_MS = 400;

/** How often the board page has read its board, cards and events, and its workspace's systems. */
function boardReads(api: ReturnType<typeof mockBoard>): {
  board: number;
  cards: number;
  events: number;
  systems: number;
} {
  return {
    board: api.called(`GET /investigations/${inv.id}`).length,
    cards: api.called(`GET /investigations/${inv.id}/cards`).length,
    events: api.called(`GET /investigations/${inv.id}/events`).length,
    systems: api.called(`GET /workspaces/${inv.workspace_id}/systems`).length,
  };
}

beforeEach(giveLayout);
afterEach(() => vi.useRealTimers());

describe("Board header: presence", () => {
  it("tells the server this user is here, and marks who else is", async () => {
    const api = mockBoard({ extra: { "POST /investigations/:id/presence": [{ ...alice, card_id: null }, VISITOR] } });
    openBoard();
    await boardLoaded();

    const members = within(screen.getByLabelText("Members"));
    expect(await members.findByTitle(`${alice.name} (here now)`)).toBeInTheDocument();
    expect(members.getByTitle(lee.name)).toBeInTheDocument();
    expect(members.getByTitle(`${VISITOR.name} (here now)`)).toBeInTheDocument();
    expect(api.called(`POST /investigations/${inv.id}/presence`)[0]!.body).toEqual({ card_id: null });
  });

  it("follows the live presence messages, ignoring malformed entries", async () => {
    mockBoard();
    openBoard();
    await boardLoaded();
    const members = within(screen.getByLabelText("Members"));
    expect(members.getByTitle(alice.name)).toBeInTheDocument();

    liveMessage({
      topic: `inv:${inv.id}`,
      type: "presence",
      people: [{ ...alice, card_id: null }, { name: "no id" }, null, "Lee"],
    });

    expect(await members.findByTitle(`${alice.name} (here now)`)).toBeInTheDocument();
    expect(members.queryByTitle("no id (here now)")).not.toBeInTheDocument();
    liveMessage({ topic: `inv:${inv.id}`, type: "presence", people: "nobody" });
    await waitFor(() => expect(members.getByTitle(alice.name)).toBeInTheDocument());
  });

  it("shows the first six members and counts the rest", async () => {
    const members = Array.from({ length: 8 }, (_, i) => ({ user_id: `usr_${i}`, name: `Member ${i + 1}` }));
    mockBoard({ board: boardWith({ members }) });
    openBoard();
    await boardLoaded();

    expect(within(screen.getByLabelText("Members")).getAllByTitle(/^Member/)).toHaveLength(6);
    expect(screen.getByText("+2")).toBeInTheDocument();
  });

  it("keeps the board up when a heartbeat fails", async () => {
    mockBoard({ extra: { "POST /investigations/:id/presence": reply(503, { detail: "Busy" }) } });
    openBoard();
    await boardLoaded();

    expect(within(screen.getByLabelText("Members")).getByTitle(alice.name)).toBeInTheDocument();
    expect(screen.queryByText("Busy")).not.toBeInTheDocument();
  });

  it("beats again every 12 seconds", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const api = mockBoard();
    openBoard();
    await boardLoaded();
    const beats = api.called(`POST /investigations/${inv.id}/presence`).length;

    await act(() => vi.advanceTimersByTimeAsync(12_000));

    expect(api.called(`POST /investigations/${inv.id}/presence`)).toHaveLength(beats + 1);
  });

  it("names the card this user is writing, so others see it", async () => {
    const api = mockBoard({
      extra: { "POST /investigations/:id/cards": card({ id: "crd_draft", body: "Pulling the proxy logs" }) },
    });
    openBoard();
    await boardLoaded();

    fireEvent.change(screen.getByRole("textbox", { name: "New card" }), {
      target: { value: "Pulling the proxy logs" },
    });

    await waitFor(() =>
      expect(api.called(`POST /investigations/${inv.id}/presence`).at(-1)!.body).toEqual({ card_id: "crd_draft" }),
    );
  });

  it("shows who else is editing a card on that card (not this user)", async () => {
    const theirs = card({ id: "crd_theirs", body: "Lee's note", author_id: alice.user_id });
    mockBoard({
      cards: [theirs],
      extra: {
        "POST /investigations/:id/presence": [
          { ...lee, card_id: theirs.id },
          { ...VISITOR, card_id: theirs.id },
        ],
      },
    });
    openBoard();

    const theirCard = (await screen.findByText("Lee's note")).closest("article")!;
    expect(await within(theirCard).findByTitle(`${VISITOR.name} here`)).toBeInTheDocument();
    expect(lee.user_id).toBe(me.user.id); // the signed-in user
  });
});

describe("Board header: hops", () => {
  it("hops to an adjacent board and back, leaving a breadcrumb", async () => {
    const api = mockBoard({ cards: [notice], extra: { "GET /investigations/:id": byId } });
    openBoard();
    await boardLoaded();

    fireEvent.click(await screen.findByRole("button", { name: "Hop" }));
    await boardLoaded(other.title);
    const back = screen.getByRole("button", { name: `← #${inv.number} ${inv.title}` });
    expect(JSON.parse(sessionStorage.getItem("bluemeld.hops")!)).toEqual([
      { id: inv.id, ws: inv.workspace_id, number: inv.number, title: inv.title, to: other.id },
    ]);
    fireEvent.click(back);

    await boardLoaded();
    expect(screen.queryByRole("button", { name: /^← #/ })).not.toBeInTheDocument();
    expect(JSON.parse(sessionStorage.getItem("bluemeld.hops")!)).toEqual([]);
    expect(api.called(`GET /investigations/${other.id}`)).toHaveLength(1);
  });

  it("forgets the cards picked for a TTP report on hopping to another board", async () => {
    const mine = card({ id: "crd_mine", body: "my own note", author_id: me.user.id });
    mockBoard({ cards: [notice, mine], extra: { "GET /investigations/:id": byId } });
    openBoard();
    await boardLoaded();
    fireEvent.click(await screen.findByText("my own note"), { ctrlKey: true });
    expect(await screen.findByText("1 card")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Hop" }));
    await boardLoaded(other.title);

    await screen.findByText("my own note");
    expect(screen.queryByText("1 card")).not.toBeInTheDocument();
  });

  it("drops the breadcrumb of a board on arriving back at it another way", async () => {
    mockBoard();
    sessionStorage.setItem(
      "bluemeld.hops",
      JSON.stringify([{ id: inv.id, ws: inv.workspace_id, number: inv.number, title: inv.title, to: other.id }]),
    );
    openBoard();
    await boardLoaded();

    expect(screen.queryByRole("button", { name: /^← #/ })).not.toBeInTheDocument();
    expect(JSON.parse(sessionStorage.getItem("bluemeld.hops")!)).toEqual([]);
  });

  it("shows no way back on a board reached another way than the hop (regression W2-FA-14: any later board offered it)", async () => {
    mockBoard({ extra: { "GET /investigations/:id": byId } });
    // a hop from this board to a third board earlier in the tab; now the other board is opened from the list
    sessionStorage.setItem(
      "bluemeld.hops",
      JSON.stringify([{ id: inv.id, ws: inv.workspace_id, number: inv.number, title: inv.title, to: "inv_third" }]),
    );
    openBoard(`/w/${inv.workspace_id}/i/${other.id}`);
    await boardLoaded(other.title);

    fireEvent.keyDown(window, { key: "ArrowLeft", altKey: true });

    expect(screen.queryByRole("button", { name: /^← #/ })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(other.title);
  });

  it("Alt+← goes back along the breadcrumbs", async () => {
    mockBoard({ extra: { "GET /investigations/:id": byId } });
    sessionStorage.setItem(
      "bluemeld.hops",
      JSON.stringify([{ id: inv.id, ws: inv.workspace_id, number: inv.number, title: inv.title, to: other.id }]),
    );
    openBoard(`/w/${inv.workspace_id}/i/${other.id}`);
    await boardLoaded(other.title);

    fireEvent.keyDown(window, { key: "ArrowLeft", altKey: true });

    await boardLoaded();
  });

  it("Alt+← moves by word while typing, and does nothing without breadcrumbs", async () => {
    mockBoard({ extra: { "GET /investigations/:id": byId } });
    sessionStorage.setItem(
      "bluemeld.hops",
      JSON.stringify([{ id: inv.id, ws: inv.workspace_id, number: inv.number, title: inv.title, to: other.id }]),
    );
    openBoard(`/w/${inv.workspace_id}/i/${other.id}`);
    await boardLoaded(other.title);

    fireEvent.keyDown(screen.getByRole("textbox", { name: "New card" }), { key: "ArrowLeft", altKey: true });
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(other.title);
    sessionStorage.clear();
    fireEvent.keyDown(window, { key: "ArrowLeft", altKey: true });

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(other.title);
  });
});

describe("Board header: title and status", () => {
  it.each([
    ["blank", "   "],
    ["unchanged", inv.title],
  ])("doesn't save a %s title", async (_what, value) => {
    const api = mockBoard({ extra: { "PATCH /investigations/:id": recordedBoard } });
    openBoard();
    fireEvent.doubleClick(await boardLoaded());

    const box = screen.getByRole("textbox", { name: "Title" });
    fireEvent.change(box, { target: { value } });
    fireEvent.blur(box);

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(inv.title);
    expect(api.called(`PATCH /investigations/${inv.id}`)).toEqual([]);
  });

  it("says why a rename failed, and reloads the board", async () => {
    const api = mockBoard({ extra: { "PATCH /investigations/:id": reply(409, { detail: "The board is closed" }) } });
    openBoard();
    fireEvent.doubleClick(await boardLoaded());
    const loads = api.called(`GET /investigations/${inv.id}`).length;

    const box = screen.getByRole("textbox", { name: "Title" });
    fireEvent.change(box, { target: { value: "Renamed" } });
    fireEvent.keyDown(box, { key: "Enter" });

    expect(await screen.findByText("The board is closed")).toBeInTheDocument();
    await waitFor(() => expect(api.called(`GET /investigations/${inv.id}`).length).toBeGreaterThan(loads));
  });

  it("keeps editing the title while typing other keys", async () => {
    mockBoard();
    openBoard();
    fireEvent.doubleClick(await boardLoaded());

    fireEvent.keyDown(screen.getByRole("textbox", { name: "Title" }), { key: "a" });

    expect(screen.getByRole("textbox", { name: "Title" })).toHaveFocus();
  });

  it("says 'from a bulletin' when the organization has no label for bulletins", async () => {
    mockBoard({
      board: boardWith({ investigation: { bulletin_id: "blt_1" }, labels: { ...recordedBoard.labels, bulletin: "" } }),
    });
    openBoard();
    await boardLoaded();

    expect(within(head()).getByText("from a bulletin")).toBeInTheDocument();
  });

  it("still offers the adjacent boards when there are none yet", async () => {
    mockBoard({ board: boardWith({ adjacent_count: 0 }) });
    openBoard();
    await boardLoaded();

    expect(within(head()).getByRole("button", { name: "Adjacent (0)" })).toHaveClass("btn-ghost");
  });

  it("opens a draft board for the team", async () => {
    const draft = boardWith({
      investigation: { raw_status: "draft", status: { code: "draft", label: "Draft", stage: null } },
    });
    const api = mockBoard({ board: draft, extra: { "PATCH /investigations/:id": recordedBoard } });
    openBoard();
    await boardLoaded();

    fireEvent.click(screen.getByRole("button", { name: "Open this draft" }));

    await waitFor(() =>
      expect(api.called(`PATCH /investigations/${inv.id}`).map((c) => c.body)).toEqual([{ status: "open" }]),
    );
  });

  it("offers no Open this draft while the incident is archived", async () => {
    const draft = { ...archivedBoard(), investigation: { ...inv, raw_status: "draft" as const } };
    mockBoard({ board: draft });
    openBoard();
    await boardLoaded();

    expect(screen.queryByRole("button", { name: "Open this draft" })).not.toBeInTheDocument();
  });

  it("opens a draft once when the button is clicked again before the board reloads (regression: each click sent it)", async () => {
    const draft = boardWith({
      investigation: { raw_status: "draft", status: { code: "draft", label: "Draft", stage: null } },
    });
    const boardLoads = vi
      .fn()
      .mockReturnValueOnce(draft)
      .mockReturnValue(new Promise(() => undefined));
    const api = mockBoard({ board: boardLoads, extra: { "PATCH /investigations/:id": recordedBoard } });
    openBoard();
    await boardLoaded();
    const open = screen.getByRole("button", { name: "Open this draft" });

    fireEvent.click(open);
    fireEvent.click(open);
    await waitFor(() => expect(boardLoads.mock.calls.length).toBeGreaterThan(1));
    fireEvent.click(open);

    expect(api.called(`PATCH /investigations/${inv.id}`)).toHaveLength(1);
    expect(open).toBeDisabled();
  });

  it("says why a draft could not be opened", async () => {
    const draft = boardWith({ investigation: { raw_status: "draft" } });
    mockBoard({
      board: draft,
      extra: { "PATCH /investigations/:id": reply(403, { detail: "Only the team opens it" }) },
    });
    openBoard();
    await boardLoaded();

    fireEvent.click(screen.getByRole("button", { name: "Open this draft" }));

    expect(await screen.findByText("Only the team opens it")).toBeInTheDocument();
  });

  it("offers no 'Open this draft' outside the team", async () => {
    mockBoard({
      board: boardWith({ investigation: { raw_status: "draft" }, permissions: { team: false, intel: true } }),
    });
    openBoard();
    await boardLoaded();

    expect(screen.queryByRole("button", { name: "Open this draft" })).not.toBeInTheDocument();
  });

  it("marks a hypothesis-led board", async () => {
    mockBoard({ board: boardWith({ investigation: { origin: "hypothesis" } }) });
    openBoard();
    await boardLoaded();

    expect(within(head()).getByText("hypothesis-led")).toBeInTheDocument();
  });

  it.each([
    [{ total: 0, draft: 0, returned: 0, under_review: 0, accepted: 0 }, "no TTP reports"],
    [{ total: 1, draft: 1, returned: 0, under_review: 0, accepted: 0 }, "1 TTP · 1 in progress"],
    [{ total: 3, draft: 1, returned: 1, under_review: 1, accepted: 0 }, "3 TTPs · 2 in progress · 1 in review"],
    [{ total: 6, draft: 0, returned: 0, under_review: 2, accepted: 4 }, "6 TTPs · 2 in review · 4 accepted"],
  ])("counts the TTP reports: %j", async (counts, text) => {
    const ttp_counts: TtpCounts = { ...recordedBoard.ttp_counts, ...counts };
    mockBoard({ board: boardWith({ ttp_counts }) });
    openBoard();
    await boardLoaded();

    expect(within(head()).getByTitle("TTP reports from this board")).toHaveTextContent(text);
  });

  it("opens the TTP reports tab from the counts", async () => {
    mockBoard();
    openBoard();
    await boardLoaded();

    fireEvent.click(within(head()).getByTitle("TTP reports from this board"));

    expect(screen.getByRole("tab", { name: /^TTP reports/ })).toHaveAttribute("aria-selected", "true");
  });

  it("lists the adjacent boards from the header, for the team", async () => {
    mockBoard({ extra: { "GET /investigations/:id/adjacent": adjacent } });
    openBoard();
    await boardLoaded();

    fireEvent.click(within(head()).getByRole("button", { name: `Adjacent (${recordedBoard.adjacent_count})` }));

    expect(await screen.findByRole("heading", { name: "Adjacent investigations (1)" })).toBeInTheDocument();
  });

  it("shows no Adjacent button to a reader outside the team and the Intel cell", async () => {
    mockBoard({ board: readOnlyBoard() });
    openBoard();
    await boardLoaded();

    expect(within(head()).queryByRole("button", { name: /^Adjacent/ })).not.toBeInTheDocument();
  });
});

describe("Board header: the More menu", () => {
  function menuItems(): string[] {
    fireEvent.click(within(head()).getByRole("button", { name: "More" }));
    return Array.from(head().querySelectorAll(".menu button")).map((b) => b.textContent.trim());
  }

  /** The board as its lead (or an admin) sees it: they may place and lift its legal hold. */
  const holdable = (b: BoardHeader, held = false): BoardHeader =>
    boardWith({
      ...b,
      investigation: { ...b.investigation, legal_hold: held },
      permissions: { ...b.permissions, can_legal_hold: true },
    });

  it.each([
    [
      "a lead on an open board",
      holdable(recordedBoard),
      [
        "Link investigation",
        "Consolidate with an adjacent board…",
        "Close",
        "Place on legal hold…",
        "Keyboard shortcuts",
        "Open the details in their own window",
        "Show advanced tools",
      ],
    ],
    [
      "a lead on a closed board on legal hold",
      holdable(closedBoard(), true),
      [
        "Link investigation",
        "Consolidate with an adjacent board…",
        "Reopen",
        "Lift the legal hold…",
        "Keyboard shortcuts",
        "Open the details in their own window",
        "Show advanced tools",
      ],
    ],
    [
      "a reader outside the team",
      readOnlyBoard(),
      ["Keyboard shortcuts", "Open the details in their own window", "Show advanced tools"],
    ],
    [
      "a lead in an archived incident",
      archivedBoard(),
      ["Keyboard shortcuts", "Open the details in their own window", "Show advanced tools"],
    ],
  ])("offers %s what they may do", async (_who, board, items) => {
    mockBoard({ board });
    openBoard();
    await boardLoaded();

    expect(menuItems()).toEqual(items);
  });

  it.each([
    ["Link investigation", "Link another investigation"],
    ["Consolidate with an adjacent board…", "Adjacent investigations (1)"],
    ["Keyboard shortcuts", "Keyboard"],
  ])("%s opens %s", async (item, title) => {
    mockBoard({ extra: { "GET /investigations/:id/adjacent": adjacent, "GET /workspaces/:ws/investigations": [] } });
    openBoard();
    await boardLoaded();
    menuItems();

    fireEvent.click(within(head()).getByRole("button", { name: item }));

    expect(await screen.findByRole("heading", { name: title })).toBeInTheDocument();
    expect(head().querySelector(".menu")).toBeNull();
  });

  it("reopens a closed board", async () => {
    const api = mockBoard({ board: closedBoard(), extra: { "POST /investigations/:id/reopen": {} } });
    openBoard();
    await boardLoaded();
    menuItems();

    fireEvent.click(screen.getByRole("button", { name: "Reopen" }));
    fireEvent.click(within(document.querySelector<HTMLElement>(".modal")!).getByRole("button", { name: "Reopen" }));

    await waitFor(() => expect(api.called(`POST /investigations/${inv.id}/reopen`)).toHaveLength(1));
    await waitFor(() => expect(document.querySelector(".modal")).toBeNull());
  });

  it("keeps the reopen dialog open and says why when the reopen is refused", async () => {
    mockBoard({
      board: closedBoard(),
      extra: { "POST /investigations/:id/reopen": reply(403, { detail: "Only a lead can reopen the board" }) },
    });
    openBoard();
    await boardLoaded();
    menuItems();

    fireEvent.click(screen.getByRole("button", { name: "Reopen" }));
    fireEvent.click(within(document.querySelector<HTMLElement>(".modal")!).getByRole("button", { name: "Reopen" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Only a lead can reopen the board");
  });

  it("places the board on legal hold, which its header then shows", async () => {
    let board = holdable(recordedBoard);
    const api = mockBoard({
      extra: {
        "GET /investigations/:id": () => board,
        "PUT /investigations/:id/legal-hold": () => {
          board = {
            ...holdable(recordedBoard, true),
            legal_hold_placed: { by_name: "Lee Park", at: "2026-10-04T09:00:00Z" },
          };
          return {
            id: inv.id,
            legal_hold: true,
            legal_hold_by_name: "Lee Park",
            legal_hold_at: "2026-10-04T09:00:00Z",
          };
        },
      },
    });
    openBoard();
    await boardLoaded();
    menuItems();

    fireEvent.click(within(head()).getByRole("button", { name: "Place on legal hold…" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Place this board on legal hold?" })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Place on hold" }));

    await waitFor(() => expect(document.querySelector(".modal")).toBeNull());
    expect(api.called(`PUT /investigations/${inv.id}/legal-hold`).map((c) => c.body)).toEqual([{ legal_hold: true }]);
    expect(await within(head()).findByText("legal hold")).toHaveAttribute(
      "title",
      expect.stringMatching(
        /^On legal hold by Lee Park, .*: retention keeps this board, and its evidence can't be tombstoned$/,
      ),
    );
  });

  it("lifts the legal hold, and keeps the dialog open when the server refuses", async () => {
    mockBoard({
      board: holdable(recordedBoard, true),
      extra: { "PUT /investigations/:id/legal-hold": reply(403, { detail: "Only a lead can do this" }) },
    });
    openBoard();
    await boardLoaded();
    menuItems();

    fireEvent.click(within(head()).getByRole("button", { name: "Lift the legal hold…" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Lift the hold" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Only a lead can do this");
  });

  it("shows no legal hold badge on a board that isn't held", async () => {
    mockBoard({ board: holdable(recordedBoard) });
    openBoard();
    await boardLoaded();

    expect(within(head()).queryByText("legal hold")).not.toBeInTheDocument();
  });

  it("keeps the close dialog open and says why when the close is refused", async () => {
    const api = mockBoard({
      extra: { "POST /investigations/:id/close": reply(409, { detail: "Only an open board can be closed" }) },
    });
    openBoard();
    await boardLoaded();
    menuItems();

    fireEvent.click(within(head()).getByRole("button", { name: "Close" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Close this board?" })).toBeInTheDocument();
    fireEvent.change(within(dialog).getByPlaceholderText("Why (optional, recorded on the board)"), {
      target: { value: "Handed to the other team" },
    });
    fireEvent.click(within(dialog.querySelector<HTMLElement>(".modal-foot")!).getByRole("button", { name: "Close" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Only an open board can be closed");
    expect(screen.getByRole("dialog")).toBe(dialog);
    expect(within(dialog).getByPlaceholderText("Why (optional, recorded on the board)")).toHaveValue(
      "Handed to the other team",
    );
    expect(api.called(`POST /investigations/${inv.id}/close`)).toHaveLength(1);
  });
});

describe("Board banners", () => {
  it("the hypothesis bar changes the hypothesis, for the team", async () => {
    mockBoard();
    openBoard();
    await boardLoaded();

    fireEvent.click(screen.getByTitle("Current hypothesis (H to change)"));

    expect(await screen.findByRole("heading", { name: "Change the hypothesis" })).toBeInTheDocument();
  });

  it("the hypothesis bar shows the Summary tab to others", async () => {
    mockBoard({ board: boardWith({ permissions: { team: false, intel: true, can_post: false } }) });
    localStorage.setItem("bluemeld.board.tab", "events");
    openBoard();
    await boardLoaded();

    fireEvent.click(screen.getByTitle("Current hypothesis (H to change)"));

    expect(screen.queryByRole("heading", { name: "Change the hypothesis" })).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Summary" })).toHaveAttribute("aria-selected", "true");
  });

  it("shows no hypothesis bar without a hypothesis", async () => {
    mockBoard({ board: boardWith({ hypothesis: null }) });
    openBoard();
    await boardLoaded();

    expect(screen.queryByTitle("Current hypothesis (H to change)")).not.toBeInTheDocument();
  });

  it("a consolidated board points to the surviving board and takes no cards", async () => {
    mockBoard({ board: mergedBoard(other.id) });
    openBoard();
    await boardLoaded();

    expect(screen.getByText(/Consolidated\./)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open the surviving board" })).toHaveAttribute(
      "href",
      `/w/${inv.workspace_id}/i/${other.id}`,
    );
    expect(screen.getByText("This board was consolidated into another; its cards live on there.")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "New card" })).not.toBeInTheDocument();
  });

  it("a reader outside the team sees a read-only composer", async () => {
    mockBoard({ board: readOnlyBoard() });
    openBoard();
    await boardLoaded();

    expect(screen.getByText("Read-only.")).toBeInTheDocument();
  });

  it("the Intel cell sees the default read-only text when it can't post", async () => {
    mockBoard({ board: boardWith({ permissions: { team: false, intel: true, can_post: false } }) });
    openBoard();
    await boardLoaded();

    expect(screen.getByText("This board is read-only.")).toBeInTheDocument();
  });
});

describe("Board page: loading", () => {
  it("shows a spinner until the board loads", async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    mockBoard({
      extra: {
        "GET /investigations/:id": async () => {
          await held;
          return recordedBoard;
        },
      },
    });
    openBoard(BOARD_URL);

    expect(screen.getByText("Loading…")).toBeInTheDocument();
    release();
    await boardLoaded();
  });

  it("tries again after a failed load", async () => {
    let fail = true;
    mockBoard({
      extra: {
        "GET /investigations/:id": () => (fail ? reply(500, { detail: "Database is down" }) : recordedBoard),
      },
    });
    openBoard();
    await screen.findByText("Could not load this investigation");

    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await boardLoaded();
  });
});

describe("Board page: live updates", () => {
  it("refetches the board when someone else changes it", async () => {
    const api = mockBoard();
    openBoard();
    await boardLoaded();
    const loads = api.called(`GET /investigations/${inv.id}`).length;

    liveMessage({ topic: `inv:${inv.id}`, type: "card" });

    await waitFor(() => expect(api.called(`GET /investigations/${inv.id}`).length).toBeGreaterThan(loads));
  });

  it("regression: refetches only the cards and the header when a card is posted", async () => {
    const api = mockBoard();
    openBoard();
    await boardLoaded();
    await waitFor(() => expect(api.called(`GET /workspaces/${inv.workspace_id}/systems`).length).toBeGreaterThan(0));
    const before = boardReads(api);

    liveMessage({ topic: `inv:${inv.id}`, type: "card", investigation_id: inv.id, card_id: "card_1" });

    await waitFor(() => expect(boardReads(api).cards).toBeGreaterThan(before.cards));
    await new Promise((settle) => window.setTimeout(settle, QUIET_MS));
    expect(boardReads(api)).toEqual({ ...before, board: before.board + 1, cards: before.cards + 1 });
  });

  it("refetches everything the board shows for any other change to it", async () => {
    const api = mockBoard();
    openBoard();
    await boardLoaded();
    await waitFor(() => expect(api.called(`GET /workspaces/${inv.workspace_id}/systems`).length).toBeGreaterThan(0));
    const before = boardReads(api);

    liveMessage({ topic: `inv:${inv.id}`, type: "events", investigation_id: inv.id });

    await waitFor(() =>
      expect(boardReads(api)).toEqual({
        board: before.board + 1,
        cards: before.cards + 1,
        events: before.events + 1,
        systems: before.systems + 1,
      }),
    );
  });

  it("refetches the board and its workspace's lists when another board changes", async () => {
    const api = mockBoard();
    openBoard();
    await boardLoaded();
    await waitFor(() => expect(api.called(`GET /workspaces/${inv.workspace_id}/systems`).length).toBeGreaterThan(0));
    const before = boardReads(api);

    liveMessage({
      topic: `ws:${inv.workspace_id}`,
      type: "investigation",
      investigation_id: "inv_other",
      what: "observables",
    });

    await waitFor(() =>
      expect(boardReads(api)).toEqual({
        board: before.board + 1,
        cards: before.cards + 1,
        events: before.events + 1,
        systems: before.systems + 1,
      }),
    );
  });

  it.each([
    { what: "a card posted on another board", m: { investigation_id: "inv_other", what: "card" } },
    {
      what: "this board's own change, which comes on its inv: topic too",
      m: { investigation_id: inv.id, what: "events" },
    },
  ])("regression: refetches nothing on a workspace message for $what", async ({ m }) => {
    const api = mockBoard();
    openBoard();
    await boardLoaded();
    await waitFor(() => expect(api.called(`GET /workspaces/${inv.workspace_id}/systems`).length).toBeGreaterThan(0));
    const before = boardReads(api);

    liveMessage({ topic: `ws:${inv.workspace_id}`, type: "investigation", ...m });
    await new Promise((settle) => window.setTimeout(settle, QUIET_MS));

    expect(boardReads(api)).toEqual(before);
  });

  it("refetches only the cards when a card is locked or unlocked", async () => {
    const api = mockBoard();
    openBoard();
    await boardLoaded();
    const boards = api.called(`GET /investigations/${inv.id}`).length;
    const cards = api.called(`GET /investigations/${inv.id}/cards`).length;

    liveMessage({ topic: `inv:${inv.id}`, type: "lock" });
    liveMessage({ topic: `inv:${inv.id}`, type: "presence", people: [] });

    await waitFor(() => expect(api.called(`GET /investigations/${inv.id}/cards`).length).toBeGreaterThan(cards));
    expect(api.called(`GET /investigations/${inv.id}`)).toHaveLength(boards);
  });
});

describe("Board page: the side pane's tab", () => {
  it("opens on Summary when storage can't be read, and still switches tabs when it can't be written", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    mockBoard();
    openBoard();
    await boardLoaded();
    expect(screen.getByRole("tab", { name: "Summary" })).toHaveAttribute("aria-selected", "true");

    fireEvent.click(screen.getByRole("tab", { name: /^Evidence/ }));

    expect(screen.getByRole("tab", { name: /^Evidence/ })).toHaveAttribute("aria-selected", "true");
  });
});
