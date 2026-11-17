import { describe, expect, it } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, Route, Routes } from "react-router-dom";
import { emitLive, failOnce, latestToast, mockApi, nth, renderPage, reply } from "../test/render";
import { ThreadPage } from "./ThreadPage";
import {
  board,
  broken,
  cards,
  contextCard,
  events,
  gold,
  goldReply,
  onBoard,
  pending,
  question,
  threadCards,
} from "./goldTestKit";
import type { AssistanceRequest, Me } from "@shared/types";

const url = `/assistance/${onBoard.id}`;
const resolvedThread: AssistanceRequest = {
  ...onBoard,
  status: "resolved",
  resolved_at: onBoard.created_at,
  resolved_by_name: gold.user.name,
};
/** A board card the conversation does not show: the board's other hypothesis. */
const otherCard = nth(
  cards.filter((c) => c.kind === "hypothesis"),
  1,
);
/** The board's first event card. */
const eventCard = nth(
  cards.filter((c) => c.kind === "event"),
  0,
);
/** The management description of the event that card records: only the event's summary shows it. */
const eventSummaryText = events.find((e) => e.id === eventCard.event_id)!.description_management!;

function routes(o: Record<string, unknown> = {}) {
  return {
    "GET /gold/assistance": [onBoard],
    "GET /investigations/:id/cards": threadCards,
    "GET /investigations/:id/events": events,
    ...o,
  };
}

function renderThread(o: Record<string, unknown> = {}, me: Me = gold) {
  const api = mockApi(routes(o));
  renderPage(<ThreadPage />, { me, path: "/assistance/:id", url });
  return api;
}

const replyBox = () => screen.getByRole("textbox", { name: `Reply as ${gold.org.labels.gold}` });
/** The Reply button (its name ends with its shortcut, Ctrl+Enter). */
const replyButton = () => screen.getByRole("button", { name: /^Reply\s*Ctrl/ });

describe("Gold assistance thread: loading", () => {
  it("shows the loading state while the queue loads", () => {
    renderThread({ "GET /gold/assistance": pending });

    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("shows the loading state in the conversation while the board's cards load", async () => {
    renderThread({ "GET /investigations/:id/cards": pending });

    await screen.findByRole("heading", { name: onBoard.question });

    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("shows a load error when the queue fails, and loads again with Try again", async () => {
    renderThread({ "GET /gold/assistance": broken });
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load this question");
    mockApi(routes());

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("heading", { name: onBoard.question })).toBeInTheDocument();
  });

  it("says the question is not found when it is no longer in the queue", async () => {
    renderThread({ "GET /gold/assistance": [] });

    expect(await screen.findByText("Question not found")).toBeInTheDocument();
    expect(screen.queryByTestId("load-error")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Assistance/ })).toHaveAttribute("href", "/");
  });
});

describe("Gold assistance thread: the conversation", () => {
  it("reloads the conversation when the team posts on the board", async () => {
    const api = renderThread();
    await screen.findByRole("heading", { name: onBoard.question });
    const cardsOf = `GET /investigations/${onBoard.investigation!.id}/cards`;
    const loads = api.called(cardsOf).length;

    await waitFor(() => emitLive(`inv:${onBoard.investigation!.id}`, "card"));

    await waitFor(() => expect(api.called(cardsOf).length).toBeGreaterThan(loads));
  });

  it("shows the question with its platform, status and who asked it", async () => {
    renderThread();

    const heading = await screen.findByRole("heading", { level: 1, name: onBoard.question });

    const head = heading.parentElement!; // the page's header, above the conversation's cards
    expect(within(head).getByText(onBoard.platform)).toBeInTheDocument();
    expect(within(head).getByText("Open")).toBeInTheDocument();
    expect(head).toHaveTextContent(`asked by ${onBoard.requested_by_name}`);
  });

  it("links to the board the question was asked on", async () => {
    renderThread();

    const link = await screen.findByRole("link", { name: new RegExp(`#${board.investigation.number} `) });

    expect(link).toHaveAttribute("href", `/b/${board.investigation.id}`);
    expect(link).toHaveTextContent(
      `${board.workspace!.name} · #${board.investigation.number} ${board.investigation.title}`,
    );
  });

  it("shows the question's card, the card it asks about, and Gold's reply", async () => {
    renderThread();

    const about = (await screen.findByText(/Asked about a card on the board/)).parentElement!;

    expect(within(about).getByText(contextCard.body)).toBeInTheDocument();
    expect(screen.getByText(goldReply.body)).toBeInTheDocument();
    expect(screen.getAllByText(onBoard.question).length).toBeGreaterThan(1); // the heading and the card
  });

  it("asks for the cards and events of the question's board", async () => {
    const api = renderThread();

    await screen.findByText(goldReply.body);

    expect(api.called(`GET /investigations/${board.investigation.id}/cards`)).toHaveLength(1);
    expect(api.called(`GET /investigations/${board.investigation.id}/events`)).toHaveLength(1);
  });

  it.each([403, 404])(
    "says the board is no longer readable when its cards are refused (%i), and offers no board",
    async (status) => {
      renderThread({ "GET /investigations/:id/cards": reply(status, { detail: "Not readable" }) });

      expect(
        await screen.findByText("The board is no longer readable from here (the question may have been resolved)."),
      ).toBeInTheDocument();
      expect(screen.queryByTestId("load-error")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /the rest of the board/ })).not.toBeInTheDocument();
    },
  );

  it("shows a load error, not 'no longer readable', when the board's cards fail", async () => {
    renderThread({ "GET /investigations/:id/cards": broken });

    const error = await screen.findByTestId("load-error");

    expect(error).toHaveTextContent("Could not load the board");
    expect(error).toHaveTextContent("Internal Server Error");
    expect(screen.queryByText(/no longer readable/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /the rest of the board/ })).not.toBeInTheDocument();
  });

  it("loads the board's cards again on Try again", async () => {
    const api = renderThread({ "GET /investigations/:id/cards": failOnce(threadCards) });
    const error = await screen.findByTestId("load-error");

    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByText(goldReply.body)).toBeInTheDocument();
    expect(api.called(`GET /investigations/${board.investigation.id}/cards`)).toHaveLength(2);
  });

  it("says the board's timeline failed to load, and still shows the conversation", async () => {
    renderThread({ "GET /investigations/:id/events": broken });

    const error = await screen.findByTestId("load-error");

    expect(error).toHaveTextContent("Could not load the board's timeline");
    expect(error).toHaveTextContent("Internal Server Error");
    expect(screen.getByText(goldReply.body)).toBeInTheDocument();
  });

  it("loads the board's timeline again on Try again, so event cards show their summary", async () => {
    const user = userEvent.setup({ delay: null });
    const api = renderThread({ "GET /investigations/:id/events": failOnce(events) });
    await user.click(within(await screen.findByTestId("load-error")).getByRole("button", { name: "Try again" }));

    await user.click(await screen.findByRole("button", { name: /^Show the rest of the board/ }));

    expect(await screen.findByText(eventSummaryText)).toBeInTheDocument();
    expect(screen.queryByTestId("load-error")).not.toBeInTheDocument();
    expect(api.called(`GET /investigations/${board.investigation.id}/events`)).toHaveLength(2);
  });

  it("shows the rest of the board on demand, and hides it again", async () => {
    const user = userEvent.setup({ delay: null });
    renderThread();
    const toggle = await screen.findByRole("button", {
      name: `Show the rest of the board (${threadCards.length} cards)`,
    });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText(otherCard.body)).not.toBeInTheDocument();

    await user.click(toggle);

    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(toggle).toHaveTextContent(`Hide the rest of the board (${threadCards.length} cards)`);
    expect(screen.getByText(otherCard.body)).toBeInTheDocument();
  });

  it("says, in the rest of the board, that a card's text is not shown when no task of theirs cites it", async () => {
    const user = userEvent.setup({ delay: null });
    const withheld = { ...otherCard, body: "", text_withheld: true };
    renderThread({ "GET /investigations/:id/cards": threadCards.map((c) => (c.id === otherCard.id ? withheld : c)) });

    await user.click(await screen.findByRole("button", { name: /^Show the rest of the board/ }));

    expect(screen.getByText("Evidence no task of yours cites; its text isn't shown here.")).toBeInTheDocument();
  });

  it("collapses the rest of the board with Hide", async () => {
    const user = userEvent.setup({ delay: null });
    renderThread();
    await user.click(await screen.findByRole("button", { name: /^Show the rest of the board/ }));

    await user.click(screen.getByRole("button", { name: /^Hide the rest of the board/ }));

    expect(screen.queryByText(otherCard.body)).not.toBeInTheDocument();
  });

  it("has no board link, board or conversation cards for a question asked without an investigation", async () => {
    const api = renderThread({ "GET /gold/assistance": [{ ...question, investigation: null }] });

    await screen.findByRole("heading", { name: question.question });

    expect(screen.queryByRole("link", { name: /#\d+ / })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /the rest of the board/ })).not.toBeInTheDocument();
    expect(api.calls.filter((c) => c.path.startsWith("/investigations/"))).toEqual([]);
  });

  it("shows who resolved a resolved question instead of the reply box", async () => {
    renderThread({ "GET /gold/assistance": [resolvedThread] });

    expect(await screen.findByText(new RegExp(`^Resolved by ${gold.user.name} `))).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("says the organization's Gold team resolved it when the resolver is not on record", async () => {
    renderThread({ "GET /gold/assistance": [{ ...resolvedThread, resolved_by_name: null }] });

    expect(await screen.findByText(new RegExp(`^Resolved by ${gold.org.labels.gold} `))).toBeInTheDocument();
  });
});

describe("Gold assistance thread: replying", () => {
  it("labels the reply box with the organization's name for Gold", async () => {
    renderThread();

    expect(await screen.findByRole("textbox", { name: "Reply as Gold cell" })).toBeInTheDocument();
  });

  it("offers Reply only once something is written; spaces alone are not enough", async () => {
    const user = userEvent.setup({ delay: null });
    renderThread();
    await screen.findByRole("heading", { name: onBoard.question });

    await user.type(replyBox(), "   ");

    expect(replyButton()).toBeDisabled();
    expect(screen.getByRole("button", { name: "Reply and resolve" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Resolve without replying" })).toBeEnabled();
  });

  it("posts the trimmed reply to the board, clears the box and reloads the queue", async () => {
    const user = userEvent.setup({ delay: null });
    const api = renderThread({ "POST /gold/assistance/:id/reply": {} });
    await screen.findByRole("heading", { name: onBoard.question });
    await user.type(replyBox(), "  Use Process Explorer in Falcon  ");

    await user.click(replyButton());

    await waitFor(() => expect(replyBox()).toHaveValue(""));
    expect(api.called(`POST /gold/assistance/${onBoard.id}/reply`)[0]?.body).toEqual({
      body: "Use Process Explorer in Falcon",
      resolve: false,
    });
    expect(screen.getByRole("status")).toHaveTextContent("Reply posted to the board");
    await waitFor(() => expect(api.called("GET /gold/assistance")).toHaveLength(2));
  });

  it("replies and resolves in one step", async () => {
    const user = userEvent.setup({ delay: null });
    const api = renderThread({ "POST /gold/assistance/:id/reply": {} });
    await screen.findByRole("heading", { name: onBoard.question });
    await user.type(replyBox(), "Done: see the steps above");

    await user.click(screen.getByRole("button", { name: "Reply and resolve" }));

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Replied and resolved"));
    expect(api.called(`POST /gold/assistance/${onBoard.id}/reply`)[0]?.body).toEqual({
      body: "Done: see the steps above",
      resolve: true,
    });
  });

  it("sends the reply with Ctrl+Enter", async () => {
    const user = userEvent.setup({ delay: null });
    const api = renderThread({ "POST /gold/assistance/:id/reply": {} });
    await screen.findByRole("heading", { name: onBoard.question });
    await user.type(replyBox(), "Check the sensor first");

    await user.keyboard("{Control>}{Enter}{/Control}");

    await waitFor(() => expect(api.called(`POST /gold/assistance/${onBoard.id}/reply`)).toHaveLength(1));
    expect(api.called(`POST /gold/assistance/${onBoard.id}/reply`)[0]?.body).toEqual({
      body: "Check the sensor first",
      resolve: false,
    });
  });

  it("sends one reply when Ctrl+Enter is pressed twice (regression: the key didn't wait for the post)", async () => {
    const api = renderThread({ "POST /gold/assistance/:id/reply": () => new Promise(() => undefined) });
    await screen.findByRole("heading", { name: onBoard.question });
    fireEvent.change(replyBox(), { target: { value: "Check the sensor first" } });

    fireEvent.keyDown(replyBox(), { key: "Enter", ctrlKey: true });
    fireEvent.keyDown(replyBox(), { key: "Enter", ctrlKey: true });

    expect(api.called(`POST /gold/assistance/${onBoard.id}/reply`)).toHaveLength(1);
  });

  it("starts a new line on Enter without sending", async () => {
    const user = userEvent.setup({ delay: null });
    const api = renderThread({ "POST /gold/assistance/:id/reply": {} });
    await screen.findByRole("heading", { name: onBoard.question });

    await user.type(replyBox(), "First step{Enter}Second step");

    expect(replyBox()).toHaveValue("First step\nSecond step");
    expect(api.called(`POST /gold/assistance/${onBoard.id}/reply`)).toEqual([]);
  });

  it("does not send an empty reply with Ctrl+Enter", async () => {
    const user = userEvent.setup({ delay: null });
    const api = renderThread({ "POST /gold/assistance/:id/reply": {} });
    await screen.findByRole("heading", { name: onBoard.question });
    await user.click(replyBox());

    await user.keyboard("{Control>}{Enter}{/Control}");

    expect(api.called(`POST /gold/assistance/${onBoard.id}/reply`)).toEqual([]);
  });

  it("keeps the reply and shows the message when posting fails", async () => {
    const user = userEvent.setup({ delay: null });
    renderThread({ "POST /gold/assistance/:id/reply": reply(409, { detail: "This question is already closed" }) });
    await screen.findByRole("heading", { name: onBoard.question });
    await user.type(replyBox(), "Try the console");

    await user.click(replyButton());

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("This question is already closed"));
    expect(replyBox()).toHaveValue("Try the console");
    expect(replyButton()).toBeEnabled();
  });

  it("resolves without replying and goes back to the queue", async () => {
    const user = userEvent.setup({ delay: null });
    const api = renderThread({ "POST /gold/assistance/:id/resolve": {} });
    await screen.findByRole("heading", { name: onBoard.question });

    await user.click(screen.getByRole("button", { name: "Resolve without replying" }));

    expect(await screen.findByTestId("navigated-away")).toBeInTheDocument();
    expect(api.called(`POST /gold/assistance/${onBoard.id}/resolve`)[0]?.body).toEqual({});
  });

  it("says Resolved and opens the Assistance queue after resolving without replying", async () => {
    const user = userEvent.setup({ delay: null });
    mockApi(routes({ "POST /gold/assistance/:id/resolve": {} }));
    renderPage(
      <Routes>
        <Route path="/assistance/:id" element={<ThreadPage />} />
        <Route path="/" element={<p>The Assistance queue</p>} />
      </Routes>,
      { me: gold, path: "/*", url },
    );
    await screen.findByRole("heading", { name: onBoard.question });

    await user.click(screen.getByRole("button", { name: "Resolve without replying" }));

    expect(await screen.findByText("The Assistance queue")).toBeInTheDocument();
    expect(latestToast()).toHaveTextContent(/^Resolved$/);
  });

  it.each([
    ["a reply", "Reply", "POST /gold/assistance/:id/reply"],
    ["a reply that resolves", "Reply and resolve", "POST /gold/assistance/:id/reply"],
    ["resolving without a reply", "Resolve without replying", "POST /gold/assistance/:id/resolve"],
  ])("offers none of the three actions while %s is being sent", async (_what, button, route) => {
    const user = userEvent.setup({ delay: null });
    renderThread({ [route]: pending });
    await screen.findByRole("heading", { name: onBoard.question });
    await user.type(replyBox(), "Check the sensor first");

    await user.click(screen.getByRole("button", { name: new RegExp(`^${button}(?! and)`) }));

    expect(replyButton()).toBeDisabled();
    expect(screen.getByRole("button", { name: "Reply and resolve" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Resolve without replying" })).toBeDisabled();
  });

  it("stays on the question and shows the message when resolving fails", async () => {
    const user = userEvent.setup({ delay: null });
    renderThread({ "POST /gold/assistance/:id/resolve": reply(403, { detail: "Only the Gold cell may resolve" }) });
    await screen.findByRole("heading", { name: onBoard.question });

    await user.click(screen.getByRole("button", { name: "Resolve without replying" }));

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Only the Gold cell may resolve"));
    expect(screen.queryByTestId("navigated-away")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Resolve without replying" })).toBeEnabled();
  });
});

describe("Gold assistance thread: what is being written", () => {
  const other: AssistanceRequest = { ...onBoard, id: `${onBoard.id}_other`, question: "Where is the proxy log kept?" };

  it("regression: a reply being written to one question does not carry over to another", async () => {
    mockApi(routes({ "GET /gold/assistance": [onBoard, other] }));
    renderPage(
      <>
        <ThreadPage />
        <Link to={`/assistance/${other.id}`}>the other question</Link>
      </>,
      { me: gold, path: "/assistance/:id", url },
    );
    fireEvent.change(await screen.findByRole("textbox", { name: `Reply as ${gold.org.labels.gold}` }), {
      target: { value: "Half an answer to the first question" },
    });

    fireEvent.click(screen.getByRole("link", { name: "the other question" }));

    expect(await screen.findByRole("heading", { name: other.question })).toBeInTheDocument();
    expect(replyBox()).toHaveValue("");
  });

  it("regression: keeps what was typed after Reply while the reply was being posted", async () => {
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    const api = renderThread({
      "POST /gold/assistance/:id/reply": async () => {
        await held;
        return {};
      },
    });
    const box = await screen.findByRole("textbox", { name: `Reply as ${gold.org.labels.gold}` });
    fireEvent.change(box, { target: { value: "Check the proxy console" } });
    fireEvent.click(replyButton());
    await waitFor(() => expect(api.called(`POST /gold/assistance/${onBoard.id}/reply`)).toHaveLength(1));
    fireEvent.change(box, { target: { value: "Check the proxy console\nand send me the export" } });
    act(() => release());

    await waitFor(() => expect(box).toHaveValue("and send me the export"));
  });
});
