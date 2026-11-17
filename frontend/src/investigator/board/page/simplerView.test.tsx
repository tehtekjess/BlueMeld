// The board with advanced tools hidden (SPEC Part 9): the header's Adjacent and Replay move into More,
// the quick bar drops Link and Adjacent, key hints go, and a deconfliction notice offers only Open board.
// The keys keep working and nothing is lost: each folded tool is still in More.
import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderPage } from "../../../test/render";
import adjacent from "../../../test/fixtures/api/investigation-adjacent.json";
import replay from "../../../test/fixtures/api/investigation-replay.json";
import type { Me } from "@shared/types";
import { InvestigationPage } from "../InvestigationPage";
import { me, recordedBoard } from "../boardTestKit";
import { BOARD_PATH, BOARD_URL, boardLoaded, boardWith, card, cardEl, giveLayout, mockBoard } from "./pageTestKit";

const other = adjacent[0]!.investigation;
const notice = card({
  id: "crd_deconfliction",
  kind: "system",
  author_role: "system",
  body: `Shares a system with #${other.number} ${other.title}`,
  meta: { type: "deconfliction", match_id: other.id, match_number: other.number, match_title: other.title },
});
const note = card({ id: "crd_note", body: "Beacon every 60 s", author_id: me.user.id });
const otherBoard = boardWith({ investigation: { id: other.id, number: other.number, title: other.title } });

function withTools(shown: boolean): Me {
  return { ...me, user: { ...me.user, show_advanced_tools: shown } };
}

async function openAs(who: Me, cards = [note]) {
  const api = mockBoard({
    cards,
    extra: {
      "GET /investigations/:id": (_c: unknown, p: Record<string, string>) =>
        p.id === other.id ? otherBoard : recordedBoard,
      "GET /investigations/:id/adjacent": adjacent,
      "GET /investigations/:id/replay": replay,
      "GET /workspaces/:ws/investigations": [],
      "PATCH /me": {},
    },
  });
  renderPage(<InvestigationPage />, { me: who, path: BOARD_PATH, url: BOARD_URL });
  await boardLoaded();
  return api;
}

const head = (): HTMLElement => document.querySelector<HTMLElement>(".board-head")!;
const quickBar = (): HTMLElement => screen.getByRole("navigation", { name: "Quick actions" });

function openMore(): HTMLElement {
  fireEvent.click(within(head()).getByRole("button", { name: "More" }));
  return head().querySelector<HTMLElement>(".menu")!;
}

beforeEach(giveLayout);

describe("Simpler view: the header and its More menu", () => {
  it("moves Adjacent and Replay from the header into More", async () => {
    await openAs(withTools(false));

    expect(within(head()).queryByRole("button", { name: /^Adjacent/ })).not.toBeInTheDocument();
    expect(within(head()).queryByRole("button", { name: "Replay" })).not.toBeInTheDocument();
    const more = openMore();
    expect(
      within(more).getByRole("button", { name: `Adjacent boards (${recordedBoard.adjacent_count})` }),
    ).toBeVisible();
    expect(within(more).getByRole("button", { name: "Replay" })).toBeVisible();
  });

  it("opens the adjacent boards from More", async () => {
    await openAs(withTools(false));

    fireEvent.click(within(openMore()).getByRole("button", { name: /^Adjacent boards/ }));

    expect(await screen.findByRole("heading", { name: "Adjacent investigations (1)" })).toBeInTheDocument();
  });

  it("plays the replay from More", async () => {
    await openAs(withTools(false));

    fireEvent.click(within(openMore()).getByRole("button", { name: "Replay" }));

    expect(await screen.findByText("Draft replay of in-progress events")).toBeInTheDocument();
  });

  it("keeps Adjacent and Replay in the header, not in More, with advanced tools shown", async () => {
    await openAs(withTools(true));

    expect(within(head()).getByRole("button", { name: `Adjacent (${recordedBoard.adjacent_count})` })).toBeVisible();
    expect(within(head()).getByRole("button", { name: "Replay" })).toBeVisible();
    const more = openMore();
    expect(within(more).queryByRole("button", { name: /^Adjacent boards/ })).not.toBeInTheDocument();
    expect(within(more).queryByRole("button", { name: "Replay" })).not.toBeInTheDocument();
  });

  it.each([true, false])("offers the Show advanced tools switch in More (shown: %s)", async (shown) => {
    await openAs(withTools(shown));

    const toolsSwitch = within(openMore()).getByRole("switch", { name: "Show advanced tools" });

    expect(toolsSwitch).toHaveAttribute("aria-checked", String(shown));
  });
});

describe("Simpler view: the quick bar and the keys", () => {
  it("drops Link and Adjacent from the quick bar, and the key hints", async () => {
    await openAs(withTools(false));

    expect(within(quickBar()).queryByRole("button", { name: "Link investigation" })).not.toBeInTheDocument();
    expect(within(quickBar()).queryByRole("button", { name: /^Adjacent/ })).not.toBeInTheDocument();
    expect(within(quickBar()).getByRole("button", { name: "Event" })).toBeVisible();
    expect(quickBar().querySelector(".qb-key")).toBeNull();
  });

  it("shows them all, with their keys, with advanced tools shown", async () => {
    await openAs(withTools(true));

    expect(within(quickBar()).getByRole("button", { name: "Link investigation" })).toBeVisible();
    expect(within(quickBar()).getByRole("button", { name: /^Adjacent/ })).toBeVisible();
    expect(quickBar().querySelectorAll(".qb-key").length).toBeGreaterThan(0);
  });

  it.each([
    ["n", "Adjacent investigations (1)"],
    ["l", "Link another investigation"],
  ])("keeps the %s key working", async (key, title) => {
    await openAs(withTools(false));

    fireEvent.keyDown(window, { key });

    expect(await screen.findByRole("heading", { name: title })).toBeInTheDocument();
  });

  it("keeps P playing the replay", async () => {
    const api = await openAs(withTools(false));

    fireEvent.keyDown(window, { key: "p" });

    await waitFor(() =>
      expect(api.called(`GET /investigations/${recordedBoard.investigation.id}/replay`)).toHaveLength(1),
    );
  });

  it.each([
    [false, null],
    [true, "↵"],
  ])("shows the composer's Done key only with advanced tools shown (%s)", async (shown, hint) => {
    await openAs(withTools(shown));

    fireEvent.change(screen.getByRole("textbox", { name: "New card" }), { target: { value: "Ready" } });

    const done = screen.getByRole("button", { name: /^Done/ });
    expect(done.querySelector(".kbd")?.textContent ?? null).toBe(hint);
  });

  it("hides the key hints in a card's menu", async () => {
    await openAs(withTools(false));
    const el = await waitFor(() => cardEl(note.id));

    fireEvent.click(within(el).getByRole("button", { name: "More" }));

    expect(within(el).getByRole("button", { name: /Pin/ })).toBeVisible();
    expect(el.querySelector(".menu .kbd")).toBeNull();
  });
});

describe("Simpler view: a deconfliction notice", () => {
  it("offers only Open board, which goes to the other board", async () => {
    await openAs(withTools(false), [notice]);
    const el = await waitFor(() => cardEl(notice.id));

    expect(
      within(el)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Open board"]);
    fireEvent.click(within(el).getByRole("button", { name: "Open board" }));

    expect(await boardLoaded(other.title)).toBeInTheDocument();
  });

  it("offers Hop, Peek, Link and Consolidate with advanced tools shown", async () => {
    await openAs(withTools(true), [notice]);
    const el = await waitFor(() => cardEl(notice.id));

    expect(
      within(el)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Hop", "Peek", "Link", "Consolidate"]);
  });
});

describe("Simpler view: switching it from the board", () => {
  it("saves the switch from More", async () => {
    const api = await openAs(withTools(false));

    fireEvent.click(within(openMore()).getByRole("switch", { name: "Show advanced tools" }));

    await waitFor(() => expect(api.called("PATCH /me")).toHaveLength(1));
    expect(api.called("PATCH /me")[0]!.body).toEqual({ show_advanced_tools: true });
  });
});
