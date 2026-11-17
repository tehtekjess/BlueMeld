import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { emitLive, mockApi, renderPage, reply } from "../test/render";
import { BoardPage } from "./BoardPage";
import {
  board,
  broken,
  cards,
  contextCard,
  events,
  executor,
  gold,
  onBoard,
  pending,
  question,
  recordedTasks,
  todoTask,
} from "./goldTestKit";
import type { Me } from "@shared/types";

const inv = board.investigation;
const url = `/b/${inv.id}`;
/** The recorded firewall block, still to do: it was raised on the recorded board. */
const task = todoTask();

function routes(o: Record<string, unknown> = {}) {
  return {
    "GET /investigations/:id": board,
    "GET /investigations/:id/cards": cards,
    "GET /investigations/:id/events": events,
    "GET /gold/assistance": [],
    "GET /gold/tasks": [],
    ...o,
  };
}

function renderBoard(o: Record<string, unknown> = {}, me: Me = gold) {
  const api = mockApi(routes(o));
  renderPage(<BoardPage />, { me, path: "/b/:id", url });
  return api;
}

async function showTimeline() {
  await userEvent.click(await screen.findByRole("tab", { name: /^Timeline/ }));
}

describe("Gold board: loading", () => {
  it("shows the loading state while the board loads", () => {
    renderBoard({ "GET /investigations/:id": pending });

    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("loads the board again with Try again after a failed load", async () => {
    renderBoard({ "GET /investigations/:id": broken });
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load this investigation");
    mockApi(routes());

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("heading", { name: inv.title })).toBeInTheDocument();
  });

  it("says why Gold cannot read the board, in the organization's words, when it is refused", async () => {
    renderBoard({ "GET /investigations/:id": reply(404, { detail: "Investigation not found" }) });

    expect(await screen.findByText("This investigation is not readable")).toBeInTheDocument();
    expect(
      screen.getByText(
        `${gold.org.labels.gold} can read an investigation while it has an open question or task for you.`,
      ),
    ).toBeInTheDocument();
  });

  it("shows the stream loading, with no count yet, while the cards load", async () => {
    renderBoard({ "GET /investigations/:id/cards": pending });

    await screen.findByRole("heading", { name: inv.title });

    expect(screen.getByRole("tab", { name: "Stream (…)" })).toBeInTheDocument();
    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("shows a load error for the cards, and loads them again with Try again", async () => {
    renderBoard({ "GET /investigations/:id/cards": broken });
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load the cards");
    mockApi(routes());

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText(contextCard.body)).toBeInTheDocument();
  });

  it("shows a load error for the timeline, and loads it again with Try again", async () => {
    renderBoard({ "GET /investigations/:id/events": broken });
    await showTimeline();
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load the timeline");
    mockApi(routes());

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findAllByRole("listitem")).toHaveLength(events.length);
  });

  it("shows the timeline loading while the events load", async () => {
    renderBoard({ "GET /investigations/:id/events": pending });

    await showTimeline();

    expect(screen.getByRole("tab", { name: "Timeline (…)" })).toBeInTheDocument();
    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });
});

describe("Gold board: reading it", () => {
  it("reloads the header, the cards and the timeline when the board changes", async () => {
    const api = renderBoard();
    await screen.findByRole("heading", { name: inv.title });
    const loads = (path: string) => api.called(`GET /investigations/${inv.id}${path}`).length;
    const before = { header: loads(""), cards: loads("/cards"), events: loads("/events") };

    await waitFor(() => emitLive(`inv:${inv.id}`, "card"));

    await waitFor(() => expect(loads("")).toBeGreaterThan(before.header));
    await waitFor(() => expect(loads("/cards")).toBeGreaterThan(before.cards));
    await waitFor(() => expect(loads("/events")).toBeGreaterThan(before.events));
  });

  it("shows the investigation's status, team, number, current read and summary, marked read only", async () => {
    renderBoard();

    const heading = await screen.findByRole("heading", { level: 1, name: inv.title });

    const head = heading.parentElement!; // the page's header, above the stream's cards
    expect(within(head).getByText(inv.status.label)).toBeInTheDocument();
    expect(within(head).getByText("read only")).toBeInTheDocument();
    expect(head).toHaveTextContent(`${board.workspace!.name} · #${inv.number} · opened`);
    expect(within(head).getByText(`Current read: ${board.hypothesis!.text}`)).toBeInTheDocument();
    expect(within(head).getByText(inv.summary)).toBeInTheDocument();
  });

  it("leaves out the current read and summary when the board has neither", async () => {
    renderBoard({ "GET /investigations/:id": { ...board, hypothesis: null, investigation: { ...inv, summary: "" } } });

    await screen.findByRole("heading", { name: inv.title });

    expect(screen.queryByText(/^Current read:/)).not.toBeInTheDocument();
  });

  it("shows the stream with its card count", async () => {
    renderBoard();

    expect(await screen.findByRole("tab", { name: `Stream (${cards.length})` })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByText(contextCard.body)).toBeInTheDocument();
  });

  it("says a card's text is not shown when it is evidence no task of theirs cites", async () => {
    const withheld = { ...contextCard, body: "", text_withheld: true };
    renderBoard({ "GET /investigations/:id/cards": [withheld] });

    expect(await screen.findByText("Evidence no task of yours cites; its text isn't shown here.")).toBeInTheDocument();
  });

  it("says nothing of the kind under a card it reads whole", async () => {
    renderBoard();

    expect(await screen.findByText(contextCard.body)).toBeInTheDocument();
    expect(screen.queryByText(/its text isn't shown/)).not.toBeInTheDocument();
  });

  it("switches to the timeline, one entry per event", async () => {
    renderBoard();

    await showTimeline();

    expect(screen.getByRole("tab", { name: `Timeline (${events.length})` })).toHaveAttribute("aria-selected", "true");
    expect(screen.getAllByRole("listitem")).toHaveLength(events.length);
    expect(screen.queryByText(contextCard.body)).not.toBeInTheDocument();
  });

  it("says the stream has no cards yet when it is empty", async () => {
    renderBoard({ "GET /investigations/:id/cards": [] });

    expect(await screen.findByText("No cards yet")).toBeInTheDocument();
  });

  it("says the timeline has no events yet when it is empty", async () => {
    renderBoard({ "GET /investigations/:id/events": [] });

    await showTimeline();

    expect(await screen.findByText("No timeline events yet")).toBeInTheDocument();
  });

  it("goes back to the previous page with Back", async () => {
    vi.spyOn(window.history, "length", "get").mockReturnValue(2);
    const back = vi.spyOn(window.history, "back").mockImplementation(() => undefined);
    renderBoard();
    await screen.findByRole("heading", { name: inv.title });

    await userEvent.click(screen.getByRole("button", { name: "Back" }));

    expect(back).toHaveBeenCalledTimes(1);
  });
});

describe("Gold board: why Gold sees it", () => {
  it("links to Gold's open question on the board, naming its platform", async () => {
    renderBoard({ "GET /gold/assistance": [onBoard] });

    const link = await screen.findByRole("link", { name: /Open question/ });

    expect(link).toHaveAttribute("href", `/assistance/${onBoard.id}`);
    expect(link).toHaveTextContent(`Open question (${onBoard.platform}): ${onBoard.question}`);
  });

  it("names an open question without a platform plainly", async () => {
    renderBoard({ "GET /gold/assistance": [{ ...onBoard, platform: "" }] });

    expect(await screen.findByRole("link", { name: /Open question/ })).toHaveTextContent(
      `Open question: ${onBoard.question}`,
    );
  });

  it("links to the approved task on the board", async () => {
    renderBoard({ "GET /gold/tasks": [task] });

    const link = await screen.findByRole("link", { name: /Task:/ });

    expect(link).toHaveAttribute("href", "/tasks");
    expect(link).toHaveTextContent(`Task: ${task.action_type!.label} on ${task.target_system!.label}`);
  });

  it("names a task's typed target when no system was chosen", async () => {
    renderBoard({ "GET /gold/tasks": [{ ...task, target_system: null, target: "198.51.100.23" }] });

    expect(await screen.findByRole("link", { name: /Task:/ })).toHaveTextContent("on 198.51.100.23");
  });

  it("does not count resolved questions, executed tasks, or items on other boards", async () => {
    renderBoard({
      // the recorded question was asked on another board
      "GET /gold/assistance": [{ ...onBoard, status: "resolved" }, question],
      "GET /gold/tasks": [...recordedTasks, todoTask({ investigation: question.investigation })],
    });

    await screen.findByText(contextCard.body);

    expect(screen.queryByRole("link", { name: /Open question|Task:/ })).not.toBeInTheDocument();
  });

  it("shows an executor's task without asking for the Gold queue", async () => {
    const api = renderBoard({ "GET /gold/tasks": [task] }, executor);

    expect(await screen.findByRole("link", { name: /Task:/ })).toBeInTheDocument();
    expect(api.called("GET /gold/assistance")).toEqual([]);
  });
});

describe("Gold board: refreshes", () => {
  it("regression: a failed refresh keeps the board on screen", async () => {
    let fail = false;
    const api = mockApi(routes({ "GET /investigations/:id": () => (fail ? broken : board) }));
    renderPage(<BoardPage />, { me: gold, path: "/b/:id", url });
    expect(await screen.findByRole("heading", { name: inv.title })).toBeInTheDocument();
    fail = true;
    const loads = api.called(`GET /investigations/${inv.id}`).length;

    await waitFor(() => emitLive(`inv:${inv.id}`, "card"));
    await waitFor(() => expect(api.called(`GET /investigations/${inv.id}`).length).toBeGreaterThan(loads));

    expect(screen.getByRole("heading", { name: inv.title })).toBeInTheDocument();
    expect(screen.queryByText("Could not load this investigation")).not.toBeInTheDocument();
  });
});
