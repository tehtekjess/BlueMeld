import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { Card } from "@shared/types";
import { reply } from "../../../test/render";
import adjacent from "../../../test/fixtures/api/investigation-adjacent.json";
import replay from "../../../test/fixtures/api/investigation-replay.json";
import actionTypes from "../../../test/fixtures/api/action-types.json";
import investigations from "../../../test/fixtures/api/workspace-investigations.json";
import ttp from "../../../test/fixtures/api/ttp-report.json";
import { me } from "../boardTestKit";
import { FILE_ACCEPT } from "../constants";
import {
  BOARD_URL,
  boardLoaded,
  boardWith,
  card,
  cardEl,
  closedBoard,
  giveLayout,
  inv,
  mockBoard,
  openBoard,
  readOnlyBoard,
  recordedCards,
} from "./pageTestKit";

const mine = card({ id: "crd_mine", body: "my own note", author_id: me.user.id });
const excerpt = recordedCards.find((c) => c.kind === "excerpt")!;
const eventCard = recordedCards.find((c) => c.kind === "event")!;
const CARDS: Card[] = [mine, excerpt, eventCard];

/** The routes the board's dialogs read. */
const DIALOG_ROUTES = {
  "GET /investigations/:id/adjacent": adjacent,
  "GET /action-types": actionTypes,
  "GET /workspaces/:ws/investigations": investigations,
  "GET /investigations/:id/technique-hints": [],
  "POST /investigations/:id/events/suggest": [],
  "GET /investigations/:id/replay": replay,
};

function key(k: string, init: Partial<KeyboardEventInit> = {}): void {
  fireEvent.keyDown(window, { key: k, ...init });
}

function selectedCard(): string | null {
  return document.querySelector<HTMLElement>("article.selected")?.dataset.cardId ?? null;
}

function dialogTitle(): string | null {
  return document.querySelector(".modal-head h2")?.textContent ?? null;
}

async function openRecorded(o: Parameters<typeof mockBoard>[0] = {}) {
  const api = mockBoard({ cards: CARDS, ...o, extra: { ...DIALOG_ROUTES, ...o.extra } });
  openBoard();
  await boardLoaded();
  await screen.findByText("my own note");
  return api;
}

beforeEach(giveLayout);

describe("Board shortcuts: dialogs", () => {
  it.each([
    ["e", "New event"],
    ["f", "Add findings"],
    ["n", "Adjacent investigations (1)"],
    ["h", "Change the hypothesis"],
    ["c", "@coach"],
    ["g", "Ask Gold cell"],
    ["a", "Request action"],
    ["l", "Link another investigation"],
    ["?", "Keyboard"],
  ])("%s opens %s", async (k, title) => {
    await openRecorded();

    key(k);

    await waitFor(() => expect(dialogTitle()).toBe(title));
  });

  it("M makes events from the card under the cursor", async () => {
    const api = await openRecorded();
    fireEvent.click(screen.getByText("my own note"));

    key("m");

    await waitFor(() => expect(dialogTitle()).toBe("Make events from this card"));
    expect(api.called(`POST /investigations/${inv.id}/events/suggest`).map((c) => c.body)).toEqual([
      { card_id: mine.id },
    ]);
  });

  it("M does nothing without a card under the cursor", async () => {
    await openRecorded();

    key("m");

    expect(dialogTitle()).toBeNull();
  });

  it("Shift+T reports the card under the cursor as a TTP", async () => {
    const api = await openRecorded();
    fireEvent.click(screen.getByText("my own note"));

    key("T", { shiftKey: true });

    await waitFor(() => expect(dialogTitle()).toBe("Report as TTP"));
    expect(screen.getByText(/^From 1 card\./)).toBeInTheDocument();
    await waitFor(() =>
      expect(api.calls.find((c) => c.path.endsWith("/technique-hints"))?.query.get("card_ids")).toBe(mine.id),
    );
  });

  it("Shift+T on an event card reports its event", async () => {
    await openRecorded();
    fireEvent.click(cardEl(eventCard.id));

    key("T", { shiftKey: true });

    expect(await screen.findByText(/^From 1 event\./)).toBeInTheDocument();
  });

  it("P plays the board's events", async () => {
    await openRecorded();

    key("p");

    expect(await screen.findByText("Draft replay of in-progress events")).toBeInTheDocument();
  });

  it("P says when there is nothing to replay", async () => {
    await openRecorded({ extra: { "GET /investigations/:id/replay": { ...replay, steps: [] } } });

    key("p");

    expect(await screen.findByText("No events to replay yet")).toBeInTheDocument();
    expect(screen.queryByText("Draft replay of in-progress events")).not.toBeInTheDocument();
  });

  it("P says why the replay could not load", async () => {
    await openRecorded({ extra: { "GET /investigations/:id/replay": reply(503, { detail: "Replay is warming up" }) } });

    key("p");

    expect(await screen.findByText("Replay is warming up")).toBeInTheDocument();
  });

  it("the header's Replay button plays the events too", async () => {
    await openRecorded();

    fireEvent.click(screen.getByRole("button", { name: "Replay" }));

    expect(await screen.findByText("Draft replay of in-progress events")).toBeInTheDocument();
  });
});

describe("Board shortcuts: the stream and the composer", () => {
  it("J and K move the cursor through the cards, and stop at the ends", async () => {
    await openRecorded();

    key("j");
    expect(selectedCard()).toBe(mine.id);
    key("k");
    expect(selectedCard()).toBe(mine.id);
    key("j");
    key("j");
    key("j");
    expect(selectedCard()).toBe(eventCard.id);
  });

  it("K with no card under the cursor starts from the last card", async () => {
    await openRecorded();

    key("k");

    expect(selectedCard()).toBe(eventCard.id);
  });

  it("J and K do nothing on an empty board", async () => {
    mockBoard({ cards: [] });
    openBoard();
    await screen.findByText("This is the board.");

    key("j");

    expect(selectedCard()).toBeNull();
  });

  it("T pins the card under the cursor, and unpins a pinned one", async () => {
    const pinned = card({ id: "crd_pinned", body: "pinned note", author_id: me.user.id, pinned: true });
    const api = await openRecorded({ cards: [mine, pinned], extra: { "PATCH /cards/:id": {} } });

    fireEvent.click(screen.getByText("my own note"));
    key("t");
    fireEvent.click(cardEl(pinned.id));
    key("t");

    await waitFor(() =>
      expect(api.calls.filter((c) => c.method === "PATCH").map((c) => [c.path, c.body])).toEqual([
        [`/cards/${mine.id}`, { pinned: true }],
        [`/cards/${pinned.id}`, { pinned: false }],
      ]),
    );
  });

  it("T says why a pin failed", async () => {
    await openRecorded({ extra: { "PATCH /cards/:id": reply(409, { detail: "The board is closed" }) } });
    fireEvent.click(screen.getByText("my own note"));

    key("t");

    expect(await screen.findByText("The board is closed")).toBeInTheDocument();
  });

  it("O promotes a note to evidence and says so", async () => {
    await openRecorded({ extra: { "POST /cards/:id/promote-evidence": {} } });
    fireEvent.click(screen.getByText("my own note"));

    key("o");

    expect(await screen.findByText("Promoted to evidence: hashed and immutable")).toBeInTheDocument();
  });

  it.each([
    ["O", "o", "POST /cards/:id/promote-evidence", `POST /cards/${mine.id}/promote-evidence`],
    ["T", "t", "PATCH /cards/:id", `PATCH /cards/${mine.id}`],
  ])("%s held down acts once, not on every key repeat (regression)", async (_name, k, route, call) => {
    const api = await openRecorded({ extra: { [route]: {} } });
    fireEvent.click(screen.getByText("my own note"));

    key(k);
    key(k, { repeat: true });
    key(k, { repeat: true });

    await waitFor(() => expect(api.called(call)).toHaveLength(1));
  });

  it.each([
    ["O", "o", "POST /cards/:id/promote-evidence", `POST /cards/${mine.id}/promote-evidence`],
    ["T", "t", "PATCH /cards/:id", `PATCH /cards/${mine.id}`],
  ])(
    "%s pressed again before its request is answered acts once (regression: each press sent it again)",
    async (_name, k, route, call) => {
      const api = await openRecorded({ extra: { [route]: () => new Promise(() => undefined) } });
      fireEvent.click(screen.getByText("my own note"));

      key(k);
      key(k);

      expect(api.called(call)).toHaveLength(1);
    },
  );

  it("V puts the cursor in the composer", async () => {
    await openRecorded();

    key("v");

    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "New card" })));
  });

  it("S opens the file picker for screenshots, logs and captures", async () => {
    await openRecorded();
    const picker = document.querySelector<HTMLInputElement>('input[type="file"]')!;

    key("s");

    expect(picker.accept).toBe(FILE_ACCEPT);
  });

  it("I with nothing selected asks for a value to tag", async () => {
    await openRecorded();

    key("i");

    expect(await screen.findByRole("textbox", { name: "Value" })).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Tag as an observable" })).toBeInTheDocument();
  });
});

describe("Board shortcuts: the side pane", () => {
  it.each([
    ["1", /^Summary/],
    ["2", /^Events/],
    ["3", /^TTP reports/],
    ["4", /^Observables/],
    ["5", /^Systems/],
    ["6", /^Evidence/],
  ])("%s opens the %s tab", async (k, name) => {
    await openRecorded();

    key(k);

    expect(screen.getByRole("tab", { name })).toHaveAttribute("aria-selected", "true");
  });

  it("the open tab is remembered for the next visit", async () => {
    await openRecorded();
    key("4");
    expect(localStorage.getItem("bluemeld.board.tab")).toBe("observables");
  });

  it.each([
    ["evidence", /^Evidence/],
    ["not-a-tab", /^Summary/],
  ])("opens on the remembered tab: %s -> %s", async (stored, name) => {
    localStorage.setItem("bluemeld.board.tab", stored);

    await openRecorded();

    expect(screen.getByRole("tab", { name })).toHaveAttribute("aria-selected", "true");
  });
});

describe("Board shortcuts: Escape", () => {
  it("clears the picked cards first, then the cursor", async () => {
    await openRecorded();
    fireEvent.click(screen.getByText("my own note"));
    key("x");
    expect(await screen.findByText("1 card")).toBeInTheDocument();

    key("Escape");
    expect(screen.queryByText("1 card")).not.toBeInTheDocument();
    expect(selectedCard()).toBe(mine.id);
    key("Escape");

    expect(selectedCard()).toBeNull();
  });

  it("closes the TTP report drawer before anything else", async () => {
    mockBoard({ cards: CARDS, extra: { "GET /ttp-reports/:id": ttp } });
    openBoard(`${BOARD_URL}?ttp=${ttp.id}`);
    expect(await screen.findByRole("dialog", { name: `TTP report ${ttp.key}` })).toBeInTheDocument();
    fireEvent.click(screen.getByText("my own note"));

    key("Escape");

    await waitFor(() => expect(screen.queryByRole("dialog", { name: /^TTP report/ })).not.toBeInTheDocument());
    expect(selectedCard()).toBe(mine.id);
  });

  it("closes only the board's More menu, leaving the TTP drawer open (regression: one Escape closed both)", async () => {
    mockBoard({ cards: CARDS, extra: { "GET /ttp-reports/:id": ttp } });
    openBoard(`${BOARD_URL}?ttp=${ttp.id}`);
    expect(await screen.findByRole("dialog", { name: `TTP report ${ttp.key}` })).toBeInTheDocument();
    const more = within(document.querySelector<HTMLElement>(".board-head")!).getByRole("button", { name: "More" });
    fireEvent.click(more);

    fireEvent.keyDown(more, { key: "Escape" });

    expect(document.querySelector(".board-head .menu")).toBeNull();
    expect(screen.getByRole("dialog", { name: `TTP report ${ttp.key}` })).toBeInTheDocument();
  });

  it("closes only a card's … menu, keeping the card under the cursor (regression: Escape also cleared the cursor)", async () => {
    await openRecorded();
    fireEvent.click(screen.getByText("my own note"));
    const more = within(cardEl(mine.id)).getByRole("button", { name: "More" });
    fireEvent.click(more);

    fireEvent.keyDown(more, { key: "Escape" });

    expect(cardEl(mine.id).querySelector(".menu")).toBeNull();
    expect(selectedCard()).toBe(mine.id);
  });

  it("closes only the TTP drawer's More menu, not the drawer (regression: one Escape closed the drawer)", async () => {
    mockBoard({ cards: CARDS, extra: { "GET /ttp-reports/:id": ttp } });
    openBoard(`${BOARD_URL}?ttp=${ttp.id}`);
    const drawer = await screen.findByRole("dialog", { name: `TTP report ${ttp.key}` });
    const more = within(drawer.querySelector<HTMLElement>(".drawer-head")!).getByRole("button", { name: "More" });
    fireEvent.click(more);

    fireEvent.keyDown(more, { key: "Escape" });

    expect(drawer.querySelector(".drawer-head .menu")).toBeNull();
    expect(screen.getByRole("dialog", { name: `TTP report ${ttp.key}` })).toBeInTheDocument();
  });
});

describe("Board shortcuts: when they don't fire", () => {
  it("doesn't fire while typing in the composer, nor with Ctrl", async () => {
    await openRecorded();
    const box = screen.getByRole("textbox", { name: "New card" });
    box.focus();

    fireEvent.keyDown(box, { key: "e" });
    fireEvent.keyDown(box, { key: "?" });
    key("e", { ctrlKey: true });

    expect(dialogTitle()).toBeNull();
  });

  it("Alt+T tags the word at the caret while typing", async () => {
    await openRecorded();
    const box = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "New card" });
    fireEvent.change(box, { target: { value: "beacon to 203.0.113.44" } });
    box.focus();
    box.setSelectionRange(14, 14);

    fireEvent.keyDown(box, { key: "†", code: "KeyT", altKey: true });

    const menu = await screen.findByRole("dialog", { name: "Tag as an observable" });
    expect(within(menu).getByTitle("203.0.113.44")).toBeInTheDocument();
  });

  it("doesn't fire under an open dialog", async () => {
    await openRecorded();
    key("?");
    await waitFor(() => expect(dialogTitle()).toBe("Keyboard"));

    key("e");

    expect(dialogTitle()).toBe("Keyboard");
  });

  it.each([["e"], ["h"], ["c"], ["g"], ["a"], ["m"], ["i"], ["s"]])("%s does nothing on a closed board", async (k) => {
    mockBoard({ board: closedBoard(), cards: CARDS, extra: DIALOG_ROUTES });
    openBoard();
    await screen.findByText("my own note");
    fireEvent.click(screen.getByText("my own note"));

    key(k);

    expect(dialogTitle()).toBeNull();
    expect(screen.queryByRole("dialog", { name: "Tag as an observable" })).not.toBeInTheDocument();
  });

  it("on a draft board, Request action is disabled and A opens nothing, while E still opens New event", async () => {
    const draftBoard = boardWith({
      investigation: { raw_status: "draft", status: { code: "draft", label: "Draft", stage: null } },
      permissions: { can_raise_action: false },
    });
    mockBoard({ board: draftBoard, cards: CARDS, extra: DIALOG_ROUTES });
    openBoard();
    await screen.findByText("my own note");
    const bar = screen.getByRole("navigation", { name: "Quick actions" });
    expect(within(bar).getByRole("button", { name: "Request action" })).toBeDisabled();

    key("a");
    expect(dialogTitle()).toBeNull();
    key("e");

    await waitFor(() => expect(dialogTitle()).toBe("New event"));
  });

  it("Shift+T on a closed board says who may report TTPs", async () => {
    mockBoard({ board: closedBoard(), cards: CARDS });
    openBoard();
    await screen.findByText("my own note");

    key("T", { shiftKey: true });

    expect(await screen.findByText("Reporting TTPs is for the team while the board is open")).toBeInTheDocument();
    expect(dialogTitle()).toBeNull();
  });

  it.each([["n"], ["l"], ["v"]])("%s does nothing for a reader outside the team and the Intel cell", async (k) => {
    mockBoard({ board: readOnlyBoard(), cards: CARDS, extra: DIALOG_ROUTES });
    openBoard();
    await screen.findByText("my own note");

    key(k);

    expect(dialogTitle()).toBeNull();
    expect(screen.queryByRole("textbox", { name: "New card" })).not.toBeInTheDocument();
  });
});
