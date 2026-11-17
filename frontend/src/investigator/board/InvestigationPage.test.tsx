import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useLocation } from "react-router-dom";
import { mockApi, renderPage, reply } from "../../test/render";
import { InvestigationPage } from "./InvestigationPage";
import { archivedBoard } from "./boardTestKit";
import board from "../../test/fixtures/api/investigation.json";
import cards from "../../test/fixtures/api/investigation-cards.json";
import events from "../../test/fixtures/api/investigation-events.json";
import ttpRows from "../../test/fixtures/api/investigation-ttp-reports.json";
import meInvestigator from "../../test/fixtures/api/me-investigator.json";
import type { BoardHeader, Card, Me } from "@shared/types";

const me = meInvestigator as unknown as Me;
const inv = board.investigation;
const PATH = "/w/:wsId/i/:invId";
const URL_ = `/w/${inv.workspace_id}/i/${inv.id}`;

const closedBoard = {
  ...board,
  investigation: { ...inv, raw_status: "closed", status: { code: "closed", label: "Closed", stage: null } },
  permissions: {
    ...board.permissions,
    can_post: false,
    can_edit: false,
    can_report_ttp: false,
    can_raise_action: false,
    can_close: false,
    can_reopen: true,
  },
};

/** A card like the recorded ones, with changes. */
function card(o: Partial<Card>): Card {
  const base = cards.find((c) => c.kind === "note") as unknown as Card;
  return {
    ...base,
    chips: [],
    pinned: false,
    reply_to_id: null,
    ttp_report_id: null,
    evidence: null,
    locked_by: null,
    locked_by_name: null,
    meta: {},
    ...o,
  };
}

function api(o: { board?: unknown; cards?: unknown; extra?: Record<string, unknown> } = {}) {
  return mockApi({
    "GET /investigations/:id": o.board ?? board,
    "GET /investigations/:id/cards": o.cards ?? cards,
    "POST /investigations/:id/presence": [],
    "GET /investigations/:id/events": events,
    "GET /investigations/:id/ttp-reports": ttpRows,
    "GET /investigations/:id/observables": [],
    "GET /investigations/:id/evidence": [],
    "GET /investigations/:id/hypotheses": [],
    "GET /investigations/:id/assistance-requests": [],
    "GET /investigations/:id/action-requests": [],
    "GET /investigations/:id/remediations": [],
    "GET /workspaces/:ws/systems": [],
    ...o.extra,
  });
}

function open(url = URL_) {
  return renderPage(<InvestigationPage />, { me, path: PATH, url });
}

// jsdom has no layout: give elements a size so the virtualized stream renders its cards
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(900);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(900);
});

async function loaded() {
  return screen.findByRole("heading", { level: 1, name: inv.title });
}

describe("Investigation board", () => {
  it("carries Join's ?paste= text into the composer, and Enter saves it (defect 5)", async () => {
    const calls = api({
      extra: {
        "POST /investigations/:id/cards": (c: { body: { body: string } }) => card({ id: "crd_new", body: c.body.body }),
      },
    });
    open(`${URL_}?paste=${encodeURIComponent("beacon to 203.0.113.44 seen at 08:14")}`);
    const box = await screen.findByLabelText("New card");
    await waitFor(() => expect(box).toHaveValue("beacon to 203.0.113.44 seen at 08:14"));
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() =>
      expect(
        calls.called(`POST /investigations/${inv.id}/cards`).map((c) => (c.body as { body: string }).body),
      ).toEqual(["beacon to 203.0.113.44 seen at 08:14"]),
    );
  });

  it("saves an @coach card once when the coach can't run, and says why (defect 6)", async () => {
    const calls = api({
      board: { ...board, coach: { ...board.coach, paused: true } },
      extra: {
        "POST /investigations/:id/cards": (c: { body: { body: string } }) => ({
          ...card({ id: "crd_new", body: c.body.body }),
          coach_skipped: "The coach is paused by the Fusion cell",
        }),
      },
    });
    open();
    const box = await screen.findByLabelText("New card");
    fireEvent.change(box, { target: { value: "@coach what next?" } });
    expect(screen.getByText("the coach is paused")).toBeInTheDocument();
    expect(
      await screen.findByText(/coach won't answer it\. The coach is paused by the Fusion cell/, {}, { timeout: 2000 }),
    ).toBeInTheDocument();
    fireEvent.change(box, { target: { value: "@coach what next? and then" } });
    await new Promise((r) => setTimeout(r, 700));
    expect(calls.called(`POST /investigations/${inv.id}/cards`)).toHaveLength(1); // later pauses update the card instead
  });

  it("on a closed board: no @coach, no rename, and the notice says what still works (defects 7, 64, 65)", async () => {
    api({ board: closedBoard });
    open();
    await loaded();
    expect(screen.getByRole("button", { name: "@coach" })).toBeDisabled();
    fireEvent.keyDown(window, { key: "c" });
    expect(screen.queryByRole("dialog", { name: "@coach" })).not.toBeInTheDocument();
    expect(screen.queryByText("What are you stuck on?", { exact: false })).not.toBeInTheDocument();
    fireEvent.doubleClick(screen.getByRole("heading", { level: 1 }));
    expect(document.querySelector(".title-input")).toBeNull();
    expect(screen.getByRole("heading", { level: 1 })).not.toHaveAttribute("title");
    expect(
      screen.getByText(
        /This board is closed: its cards, events, observables, and evidence are read-only\. Links, consolidation, and withdrawing or reopening its TTP reports still work, and its action requests carry on\./,
      ),
    ).toBeInTheDocument();
  });

  it("in an archived incident: no @coach, no quick actions, and the notice says the incident is archived", async () => {
    api({ board: archivedBoard() });
    open();
    await loaded();

    expect(screen.getByRole("button", { name: "@coach" })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^Request action/ })).toBeDisabled();
    expect(
      screen.getByText(
        "The incident is archived: this board and everything on it are read-only. An administrator can unarchive it.",
      ),
    ).toBeInTheDocument();
  });

  it("closes the board without a reason: the reason is optional (defect 21)", async () => {
    const calls = api({ extra: { "POST /investigations/:id/close": {} } });
    open();
    await loaded();
    fireEvent.click(within(document.querySelector<HTMLElement>(".board-head")!).getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("button", { name: /^Close$/ }));
    const dialog = await screen.findByRole("dialog");
    const close = within(dialog).getByText("Close", { selector: "button" });
    expect(close).toBeEnabled();
    fireEvent.click(close);
    await waitFor(() =>
      expect(calls.called(`POST /investigations/${inv.id}/close`).map((c) => c.body)).toEqual([{ reason: "" }]),
    );
  });

  it("Escape cancels a title rename; Enter saves it (defect 22)", async () => {
    const calls = api({ extra: { "PATCH /investigations/:id": board } });
    open();
    fireEvent.doubleClick(await loaded());
    let box = screen.getByRole("textbox", { name: "Title" });
    fireEvent.change(box, { target: { value: "Renamed by mistake" } });
    fireEvent.keyDown(box, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Title" })).not.toBeInTheDocument());
    expect(calls.called(`PATCH /investigations/${inv.id}`)).toEqual([]);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(inv.title);

    fireEvent.doubleClick(screen.getByRole("heading", { level: 1 }));
    box = screen.getByRole("textbox", { name: "Title" });
    fireEvent.change(box, { target: { value: "Renamed on purpose" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() =>
      expect(calls.called(`PATCH /investigations/${inv.id}`).map((c) => c.body)).toEqual([
        { title: "Renamed on purpose" },
      ]),
    );
  });

  it("says 'from an advisory' with the exercise labels (defect 23)", async () => {
    expect((board as unknown as BoardHeader).labels.bulletin).toBe("Advisory"); // the recorded org uses the exercise labels
    api({ board: { ...board, investigation: { ...inv, bulletin_id: "blt_1" } } });
    open();
    await loaded();
    expect(screen.getByText("from an advisory")).toBeInTheDocument();
  });

  it("O, T and X follow the card menu's rules (defect 63)", async () => {
    const note = card({
      id: "crd_note",
      kind: "note",
      body: "my own note",
      author_id: me.user.id,
      author_role: "investigator",
    });
    const mgmt = card({
      id: "crd_mgmt",
      kind: "management",
      body: "Management asks for the scope",
      author_id: "usr_m",
      author_name: "Mara Okafor",
      author_role: "management",
    });
    const evidenceCard = cards.find((c) => c.evidence) as unknown as Card;
    const calls = api({
      cards: [note, mgmt, evidenceCard],
      extra: { "POST /cards/:id/promote-evidence": {}, "PATCH /cards/:id": {} },
    });
    open();
    await loaded();
    // X: a Management card is never selected for a TTP report (the menu doesn't offer it either)
    fireEvent.click(await screen.findByText("Management asks for the scope"));
    fireEvent.keyDown(window, { key: "x" });
    expect(screen.queryByText(/selected$/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("Management asks for the scope"), { ctrlKey: true });
    expect(screen.queryByText(/selected$/)).not.toBeInTheDocument();
    // O: an evidence card isn't promoted again; a note is
    fireEvent.click(document.querySelector(`[data-card-id="${evidenceCard.id}"]`)!);
    fireEvent.keyDown(window, { key: "o" });
    fireEvent.click(screen.getByText("my own note"));
    fireEvent.keyDown(window, { key: "o" });
    await waitFor(() => expect(calls.called("POST /cards/crd_note/promote-evidence")).toHaveLength(1));
    expect(calls.calls.filter((c) => c.path.endsWith("/promote-evidence"))).toHaveLength(1);
    // X on the note selects it
    fireEvent.keyDown(window, { key: "x" });
    expect(await screen.findByText("1 card")).toBeInTheDocument(); // the selection bar
  });

  it("T doesn't pin on a closed board, where the card menu is gone (defect 63)", async () => {
    const note = card({ id: "crd_note", kind: "note", body: "my own note", author_id: me.user.id });
    const calls = api({ board: closedBoard, cards: [note], extra: { "PATCH /cards/:id": {} } });
    open();
    fireEvent.click(await screen.findByText("my own note"));
    fireEvent.keyDown(window, { key: "t" });
    fireEvent.keyDown(window, { key: "o" });
    await new Promise((r) => setTimeout(r, 50));
    expect(calls.calls.filter((c) => c.method !== "GET" && c.path.startsWith("/cards/"))).toEqual([]);
  });

  it("offers Make events on an uploaded .log file (defect 29)", async () => {
    const log = card({
      id: "crd_log",
      kind: "file",
      body: "",
      author_id: me.user.id,
      evidence: {
        ...(cards.find((c) => c.evidence)!.evidence as unknown as NonNullable<Card["evidence"]>),
        id: "evd_log",
        kind: "file",
        filename: "proxy.log",
        mime: "application/octet-stream",
        has_text: true,
        card_id: "crd_log",
      },
    });
    const png = card({
      id: "crd_png",
      kind: "image",
      body: "",
      evidence: {
        ...(cards.find((c) => c.evidence)!.evidence as unknown as NonNullable<Card["evidence"]>),
        id: "evd_png",
        kind: "image",
        filename: "shot.png",
        mime: "image/png",
        has_text: false,
        card_id: "crd_png",
      },
    });
    api({ cards: [log, png] });
    open();
    await screen.findByText("proxy.log");
    expect(screen.getAllByRole("button", { name: "Make events" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Make events" }).closest("[data-card-id]")).toHaveAttribute(
      "data-card-id",
      "crd_log",
    );
  });

  it("shows a load error, not 'not found', when the board fails to load (defect 53)", async () => {
    api({ board: reply(500, { detail: "Database is down" }) });
    open();
    expect(await screen.findByText("Could not load this investigation")).toBeInTheDocument();
    expect(screen.getByText("Database is down")).toBeInTheDocument();
    expect(screen.queryByText("Investigation not found")).not.toBeInTheDocument();
  });

  it("still says 'not found' for a board that isn't there", async () => {
    api({ board: reply(404, { detail: "Investigation not found" }) });
    open();
    expect(await screen.findByText("It may be in another workspace, or it was removed.")).toBeInTheDocument();
  });

  it("shows a load error when the cards fail to load, not an empty board (defect 53)", async () => {
    api({ cards: reply(500, { detail: "Cards unavailable" }) });
    open();
    expect(await screen.findByText("Could not load the cards")).toBeInTheDocument();
    expect(screen.queryByText("This is the board.")).not.toBeInTheDocument();
  });
});

describe("Investigation board: a refetch that fails while it is on screen", () => {
  /** The board and its cards load, then every later load of them answers `failure`. */
  async function openThenFail(failure: unknown) {
    let down = false;
    api({
      board: () => (down ? failure : board),
      cards: () => (down ? failure : cards),
    });
    const { client } = open();
    await loaded();
    down = true;
    await act(() => client.invalidateQueries({ queryKey: ["board"] }));
    await act(() => client.invalidateQueries({ queryKey: ["cards"] }));
    await act(() => new Promise((r) => setTimeout(r, 0))); // the failed refetches reach the screen
    expect(client.getQueryState(["board", inv.id])?.status).toBe("error");
  }

  it("keeps the board and its stream, not 'Could not load this investigation' (regression W2-FA-4)", async () => {
    await openThenFail(reply(502, { detail: "Bad gateway" }));

    expect(screen.getByRole("heading", { level: 1, name: inv.title })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "New card" })).toBeInTheDocument();
    expect(screen.queryByText("Could not load this investigation")).not.toBeInTheDocument();
    expect(screen.queryByText("Could not load the cards")).not.toBeInTheDocument();
  });

  it("says 'not found' once the board is gone", async () => {
    await openThenFail(reply(404, { detail: "Investigation not found" }));

    expect(await screen.findByText("It may be in another workspace, or it was removed.")).toBeInTheDocument();
  });
});

describe("Investigation board: renaming", () => {
  it("keeps the rename open with the typed title when the save fails (regression: the typed title was lost)", async () => {
    const calls = api({ extra: { "PATCH /investigations/:id": reply(409, { detail: "The board is closed" }) } });
    open();
    fireEvent.doubleClick(await loaded());
    const box = screen.getByRole("textbox", { name: "Title" });
    fireEvent.change(box, { target: { value: "Renamed while it closed" } });

    fireEvent.keyDown(box, { key: "Enter" });

    expect(await screen.findByText("The board is closed")).toBeInTheDocument();
    expect(calls.called(`PATCH /investigations/${inv.id}`)).toHaveLength(1);
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Renamed while it closed");
    expect(screen.getByText("Not saved")).toBeInTheDocument();
  });

  it("closes the rename once a retried save works (regression: the typed title was lost)", async () => {
    let fail = true;
    const calls = api({
      extra: {
        "PATCH /investigations/:id": () => (fail ? reply(409, { detail: "The board is closed" }) : board),
      },
    });
    open();
    fireEvent.doubleClick(await loaded());
    const box = screen.getByRole("textbox", { name: "Title" });
    fireEvent.change(box, { target: { value: "Renamed on the second try" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await screen.findByText("Not saved");
    fail = false;

    box.focus(); // back into the box, as a click would
    fireEvent.keyDown(box, { key: "Enter" });

    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Title" })).not.toBeInTheDocument());
    expect(calls.called(`PATCH /investigations/${inv.id}`).map((c) => c.body)).toEqual([
      { title: "Renamed on the second try" },
      { title: "Renamed on the second try" },
    ]);
  });
});

describe("Investigation board: under another workspace's URL", () => {
  const otherTeam = { id: "ws_other_team", name: "Blue team 9", slug: "blue-9", code: "BLUE9", roles: ["lead"] };

  /** Where the page is now, shown so a test can read it. */
  function Where() {
    const l = useLocation();
    return <output aria-label="Location">{l.pathname + l.search}</output>;
  }

  function openUnder(wsId: string, who: Me) {
    api();
    return renderPage(
      <>
        <InvestigationPage />
        <Where />
      </>,
      { me: who, path: PATH, url: `/w/${wsId}/i/${inv.id}?ttp=ttp_1&system=sys_1` },
    );
  }

  it("moves to the board's own workspace, keeping the query string (regression W2-FA quirk 22: it used the URL's workspace)", async () => {
    openUnder(otherTeam.id, { ...me, workspaces: [...me.workspaces, otherTeam] });

    expect(await loaded()).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Location" })).toHaveTextContent(
      `/w/${inv.workspace_id}/i/${inv.id}?ttp=ttp_1&system=sys_1`,
    );
  });

  it("says not found when the user isn't on the board's team", async () => {
    openUnder(otherTeam.id, { ...me, workspaces: [otherTeam] });

    expect(await screen.findByText("It may be in another workspace, or it was removed.")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 1, name: inv.title })).not.toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Location" })).toHaveTextContent(`/w/${otherTeam.id}/i/${inv.id}`);
  });
});
