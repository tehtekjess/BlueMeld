import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { BoardHeader, Card } from "@shared/types";
import { me } from "../boardTestKit";
import {
  boardLoaded,
  card,
  cardEl,
  closedBoard,
  giveLayout,
  inv,
  mockBoard,
  openBoard,
  recordedCards,
} from "./pageTestKit";

const note = recordedCards.find((c) => c.kind === "note")!;
const hostChip = note.chips.find((x) => x.type === "host")!;
const mine = card({ id: "crd_mine", body: "beacon to 203.0.113.44 every minute", author_id: me.user.id });

function menu(): HTMLElement {
  return screen.getByRole("dialog", { name: "Tag as an observable" });
}

/** Select characters `start` to `end` of the card's text in the stream. */
function selectInCard(c: Card, start: number, end: number): void {
  const text = cardEl(c.id).querySelector(".card-text, .card-pre")!.firstChild!;
  const range = document.createRange();
  range.setStart(text, start);
  range.setEnd(text, end);
  const s = window.getSelection()!;
  s.removeAllRanges();
  s.addRange(range);
}

function selectionChanged(): void {
  act(() => {
    document.dispatchEvent(new Event("selectionchange"));
  });
}

function pill(): HTMLElement | null {
  return screen.queryByTitle("Tag the selection (I)");
}

async function openOn(cards: Card[], board?: BoardHeader) {
  const api = mockBoard({ cards, board });
  openBoard();
  await boardLoaded();
  return api;
}

beforeEach(() => {
  giveLayout();
  // jsdom has no layout: a selection measures as a fixed box
  Object.defineProperty(Range.prototype, "getBoundingClientRect", {
    configurable: true,
    value: () => new DOMRect(100, 300, 90, 16),
  });
});
afterEach(() => {
  Reflect.deleteProperty(Range.prototype, "getBoundingClientRect");
  window.getSelection()?.removeAllRanges();
});

describe("Tagging from the board", () => {
  it("I tags the text selected in a card, with the card's span", async () => {
    await openOn([mine]);
    selectInCard(mine, 10, 22);

    fireEvent.keyDown(window, { key: "i" });

    expect(within(menu()).getByTitle("203.0.113.44")).toBeInTheDocument();
  });

  it("Alt+T tags the selection in a text box", async () => {
    await openOn([mine]);
    fireEvent.doubleClick(screen.getByRole("heading", { level: 1 }));
    const title = screen.getByRole<HTMLInputElement>("textbox", { name: "Title" });
    title.setSelectionRange(0, 7);

    fireEvent.keyDown(title, { key: "†", code: "KeyT", altKey: true });

    expect(within(menu()).getByTitle(inv.title.slice(0, 7))).toBeInTheDocument();
  });

  it("Alt+T with the key reported as 't' tags too", async () => {
    await openOn([mine]);

    fireEvent.keyDown(window, { key: "t", altKey: true });

    expect(await screen.findByRole("textbox", { name: "Value" })).toBeInTheDocument();
  });

  it("a focused checkbox isn't a text box: I asks for a value instead", async () => {
    await openOn([mine]);
    const box = document.body.appendChild(document.createElement("input"));
    box.type = "checkbox";
    box.focus();

    fireEvent.keyDown(window, { key: "i" });

    expect(await screen.findByRole("textbox", { name: "Value" })).toBeInTheDocument();
    box.remove();
  });

  it("a click on a tagged value opens the menu on it", async () => {
    await openOn([note]);

    fireEvent.click(within(cardEl(note.id)).getAllByTitle(/^Hostname: WKS-FIN-07.*change type/)[0]!);

    expect(within(menu()).getByTitle("Already on this investigation")).toHaveTextContent("Hostname");
    expect(within(menu()).getByTitle(hostChip.value)).toBeInTheDocument();
  });

  it("a click on a value the card's edited text no longer holds opens the menu on the value", async () => {
    const edited = { ...note, body: "IDS alert" };
    await openOn([edited]);

    fireEvent.click(within(cardEl(note.id)).getAllByTitle(/^Hostname: WKS-FIN-07.*change type/)[0]!);

    expect(within(menu()).getByTitle(hostChip.value)).toBeInTheDocument();
  });

  it("closes the menu with Escape", async () => {
    await openOn([note]);
    fireEvent.click(within(cardEl(note.id)).getAllByTitle(/^Hostname: WKS-FIN-07.*change type/)[0]!);

    fireEvent.keyDown(menu(), { key: "Escape" });

    expect(screen.queryByRole("dialog", { name: "Tag as an observable" })).not.toBeInTheDocument();
  });

  it("says tagging is for the team on a closed board", async () => {
    await openOn([note], closedBoard());

    fireEvent.click(within(cardEl(note.id)).getAllByTitle(/^Hostname: WKS-FIN-07.*change type/)[0]!);

    expect(await screen.findByText("Tagging is for the team while the board is open")).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Tag as an observable" })).not.toBeInTheDocument();
  });
});

describe("The Tag pill", () => {
  it("appears over text selected in a card, and tags it", async () => {
    await openOn([mine]);
    selectInCard(mine, 10, 22);

    selectionChanged();
    fireEvent.click(pill()!);

    expect(pill()).toBeNull(); // the menu replaces it
    expect(within(menu()).getByTitle("203.0.113.44")).toBeInTheDocument();
  });

  it("sits just right of the selection and above it", async () => {
    await openOn([mine]);
    selectInCard(mine, 10, 22);

    selectionChanged();

    expect(pill()).toHaveStyle({ left: "194px", top: "270px" });
  });

  it("hides when the page scrolls", async () => {
    await openOn([mine]);
    selectInCard(mine, 10, 22);
    selectionChanged();

    act(() => {
      fireEvent.scroll(window);
    });

    expect(pill()).toBeNull();
  });

  it("doesn't appear for a blank or collapsed selection, or outside a card's text", async () => {
    await openOn([mine]);

    selectInCard(mine, 6, 7); // a space
    selectionChanged();
    expect(pill()).toBeNull();
    selectInCard(mine, 3, 3);
    selectionChanged();
    expect(pill()).toBeNull();
    const head = document.querySelector(".board-head .board-title")!.firstChild!;
    const range = document.createRange();
    range.setStart(head, 0);
    range.setEnd(head, 7);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    selectionChanged();
    expect(pill()).toBeNull();
  });

  it("isn't offered on a closed board", async () => {
    await openOn([mine], closedBoard());
    selectInCard(mine, 10, 22);

    selectionChanged();

    expect(pill()).toBeNull();
  });
});

describe("The stream pane", () => {
  it("Reply quotes the card over the composer, and cancel drops it", async () => {
    await openOn([note]);

    fireEvent.click(within(cardEl(note.id)).getByRole("button", { name: "Reply" }));

    expect(await screen.findByText(`Replying to ${note.author_name}:`, { exact: false })).toBeInTheDocument();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "New card" })));
    fireEvent.click(screen.getByRole("button", { name: "cancel" }));
    expect(screen.queryByText(/Replying to/)).not.toBeInTheDocument();
  });
});
