import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { failOnce, mockApi, nth, renderPage, reply, type ApiCall } from "../test/render";
import { findToast, never } from "./intelTestKit";
import { Questions } from "./Questions";
import investigationSample from "../test/fixtures/api/intel-investigations.json";
import meIntelLead from "../test/fixtures/api/me-intel-lead.json";
import peopleSample from "../test/fixtures/api/workspace-question-people.json";
import questionSample from "../test/fixtures/api/intel-questions.json";
import requirementsSample from "../test/fixtures/api/management-requirements.json";
import workspaces from "../test/fixtures/api/workspaces.json";
import type { Investigation, Me, Question, Requirement } from "@shared/types";

const lead = meIntelLead as unknown as Me;
const questions = questionSample as unknown as Question[];
const requirements = requirementsSample as unknown as Requirement[];
const investigations = investigationSample as unknown as Investigation[];
const onBoard = questions.find((q) => q.anchor.kind === "investigation")!;
const onObservable = questions.find((q) => q.anchor.kind === "observable")!;
const team = nth(workspaces, 0);
const teamBoards = investigations.filter((i) => i.workspace_id === team.id);
const board = nth(teamBoards, 0);
const teamPeople = peopleSample.people.filter((p) => p.cell === "team");
const person = nth(teamPeople, 0);
/** The board question once answered by the Intel lead. */
const answered: Question = {
  ...onBoard,
  status: "answered",
  answer: "Yes: the VPN session reached it at 10:58.",
  answered_by: { id: lead.user.id, name: lead.user.name, cell: "intel" },
  answered_at: "2026-10-02T04:00:00Z",
};

/** GET /intel/investigations?workspace_id=: that team's open boards. */
function boardsOf(call: ApiCall): Investigation[] {
  return investigations.filter((i) => i.workspace_id === call.query.get("workspace_id"));
}

function renderQuestions(routes: Record<string, unknown> = {}) {
  const api = mockApi({
    "GET /intel/questions": questions,
    "GET /workspaces": workspaces,
    "GET /intel/investigations": boardsOf,
    "GET /workspaces/:id/questions/people": peopleSample,
    ...routes,
  });
  renderPage(<Questions />, { me: lead, path: "/questions" });
  return api;
}

/** The query of each GET /intel/questions, as "status|for_kind". */
function listQueries(api: ReturnType<typeof mockApi>): string[] {
  return api.called("GET /intel/questions").map((c) => `${c.query.get("status")}|${c.query.get("for_kind")}`);
}

/** The card that shows `q`'s text. */
async function cardOf(q: Question): Promise<HTMLElement> {
  return (await screen.findByText(q.text)).closest<HTMLElement>(".qcard")!;
}

describe("Intel questions: states", () => {
  it("shows a spinner while the questions load", () => {
    renderQuestions({ "GET /intel/questions": never });

    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("shows a load error with Try again, and the questions once the retry succeeds", async () => {
    let failing = true;
    renderQuestions({
      "GET /intel/questions": () => (failing ? reply(500, { detail: "Database unavailable" }) : questions),
    });

    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the questions");
    failing = false;
    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByText(onBoard.text)).toBeInTheDocument();
  });

  it.each([
    ["open questions for the cell", "intel", "open", "No open questions for the Fusion cell"],
    ["any questions for the cell", "intel", "", "No questions for the Fusion cell"],
    ["any team's answered questions", "", "answered", "No questions"],
  ])("says when there are no %s", async (_what, whose, status, empty) => {
    renderQuestions({ "GET /intel/questions": [] });
    await screen.findByText("No open questions for the Fusion cell");

    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Whose questions" }), whose);
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Status" }), status);

    expect(await screen.findByText(empty)).toBeInTheDocument();
  });
});

describe("Intel questions: the list", () => {
  it("asks for the cell's open questions first and groups them by team", async () => {
    const api = renderQuestions();

    const card = await cardOf(onBoard);

    expect(listQueries(api)).toEqual(["open|intel"]);
    expect(card.closest("section")!.querySelector(".section-title")).toHaveTextContent(team.name);
    expect(screen.getAllByText(/asked · for/)).toHaveLength(questions.length);
  });

  it.each([
    ["every team's questions", "Whose questions", "", "open|null"],
    ["the can't-answer ones", "Status", "cant", "cant|intel"],
    ["all statuses", "Status", "", "|intel"], // status= : every status (left out, the server lists the open ones)
  ])("asks again for %s", async (_what, select, value, query) => {
    const api = renderQuestions();
    await cardOf(onBoard);

    await userEvent.selectOptions(screen.getByRole("combobox", { name: select }), value);

    await waitFor(() => expect(listQueries(api)).toEqual(["open|intel", query]));
  });

  it("opens a board question's board from its anchor", async () => {
    renderQuestions();
    const card = await cardOf(onBoard);

    await userEvent.click(within(card).getByRole("button", { name: onBoard.anchor.label }));

    expect(screen.getByTestId("navigated-away")).toBeInTheDocument();
  });

  it("shows other anchors as plain text, and offers Intel no Remove", async () => {
    renderQuestions();
    const card = await cardOf(onObservable);

    expect(within(card).queryByRole("button", { name: onObservable.anchor.label })).not.toBeInTheDocument();
    expect(within(card).getByText(onObservable.anchor.label)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove" })).not.toBeInTheDocument();
  });
});

describe("Intel questions: answering", () => {
  const answerRoute = `POST /questions/${onBoard.id}/answer`;

  async function startAnswer(): Promise<HTMLElement> {
    const card = await cardOf(onBoard);
    await userEvent.click(within(card).getByRole("button", { name: "Answer" }));
    return card;
  }

  it("answers a question and reloads the list", async () => {
    const api = renderQuestions({ "POST /questions/:id/answer": answered });
    const card = await startAnswer();

    await userEvent.click(within(card).getByRole("textbox", { name: "Answer" }));
    await userEvent.paste(`  ${answered.answer} `);
    await userEvent.click(within(card).getByRole("button", { name: "Mark answered" }));

    expect(await findToast("Answered")).toBeInTheDocument();
    expect(api.called(answerRoute)[0]?.body).toEqual({ status: "answered", answer: answered.answer, evidence_ids: [] });
    await waitFor(() => expect(api.called("GET /intel/questions")).toHaveLength(2));
  });

  it("marks a question as one the cell can't answer, with why", async () => {
    const api = renderQuestions({ "POST /questions/:id/answer": { ...answered, status: "cant" } });
    const card = await startAnswer();

    await userEvent.click(within(card).getByRole("textbox", { name: "Answer" }));
    await userEvent.paste("We have no VPN logs that far back.");
    await userEvent.click(within(card).getByRole("button", { name: "Can't answer" }));

    expect(await findToast("Marked as can't answer")).toBeInTheDocument();
    expect(api.called(answerRoute)[0]?.body).toEqual({
      status: "cant",
      answer: "We have no VPN logs that far back.",
      evidence_ids: [],
    });
  });

  it.each([
    ["Mark answered", "Write the answer first"],
    ["Can't answer", "Say why it can't be answered"],
  ])("will not send an empty answer (%s)", async (button, message) => {
    const api = renderQuestions();
    const card = await startAnswer();

    await userEvent.type(within(card).getByRole("textbox", { name: "Answer" }), "   ");
    await userEvent.click(within(card).getByRole("button", { name: button }));

    expect(await findToast(message)).toBeInTheDocument();
    expect(api.called(answerRoute)).toHaveLength(0);
  });

  it.each([
    [409, "The question is already answered"],
    [422, "The answer is too long"],
  ])("keeps the answer form open with the message when the answer is refused (%i)", async (status, detail) => {
    renderQuestions({ "POST /questions/:id/answer": reply(status, { detail }) });
    const card = await startAnswer();

    await userEvent.type(within(card).getByRole("textbox", { name: "Answer" }), "Yes.");
    await userEvent.click(within(card).getByRole("button", { name: "Mark answered" }));

    expect(await findToast(detail)).toBeInTheDocument();
    expect(within(card).getByRole("textbox", { name: "Answer" })).toHaveValue("Yes.");
  });

  it("closes the answer form on Cancel", async () => {
    renderQuestions();
    const card = await startAnswer();

    await userEvent.click(within(card).getByRole("button", { name: "Cancel" }));

    expect(within(card).queryByRole("textbox", { name: "Answer" })).not.toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Answer" })).toBeInTheDocument();
  });

  it("shows an answered question's answer and reopens it", async () => {
    const api = renderQuestions({ "GET /intel/questions": [answered], "POST /questions/:id/reopen": onBoard });
    const card = await cardOf(answered);

    expect(within(card).getByText(answered.answer)).toBeInTheDocument();
    await userEvent.click(within(card).getByRole("button", { name: "Reopen" }));

    await waitFor(() => expect(api.called(`POST /questions/${answered.id}/reopen`)).toHaveLength(1));
    await waitFor(() => expect(api.called("GET /intel/questions")).toHaveLength(2));
  });
});

describe("Intel questions: asking a team", () => {
  const askRoute = `POST /workspaces/${team.id}/questions`;
  const select = (name: string) => screen.getByRole("combobox", { name });

  async function openAsk() {
    await userEvent.click(await screen.findByRole("button", { name: "Ask a team" }));
  }

  async function pickTeamAndBoard() {
    await userEvent.selectOptions(select("Blue team"), team.id);
    await userEvent.selectOptions(
      select("Board"),
      await screen.findByRole("option", { name: `#${board.number} ${board.title}` }),
    );
  }

  it("opens and closes the ask panel", async () => {
    renderQuestions();

    await openAsk();
    expect(screen.getByRole("textbox", { name: "Question" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Close" }));

    expect(screen.queryByRole("textbox", { name: "Question" })).not.toBeInTheDocument();
  });

  it("keeps the board and recipient disabled until a team is chosen", async () => {
    renderQuestions();

    await openAsk();

    expect(select("Board")).toBeDisabled();
    expect(select("For")).toBeDisabled();
    expect(
      within(select("Blue team"))
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Choose a blue team…", ...workspaces.map((w) => w.name)]);
  });

  it("offers the team's open boards and its own people, not the Intel cell", async () => {
    const api = renderQuestions();
    await openAsk();

    await userEvent.selectOptions(select("Blue team"), team.id);

    expect(await screen.findAllByRole("option", { name: /^#\d+ / })).toHaveLength(teamBoards.length);
    expect(
      within(select("For"))
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Everyone on the team", ...teamPeople.map((p) => p.name)]);
    expect(api.called("GET /intel/investigations")[0]?.query.get("status")).toBe("open");
  });

  it("asks the whole team about a board, then closes the panel and reloads", async () => {
    const api = renderQuestions({ [`POST /workspaces/:id/questions`]: onBoard });
    await openAsk();
    await pickTeamAndBoard();

    await userEvent.click(screen.getByRole("textbox", { name: "Question" }));
    await userEvent.paste("  Did WEB-01 reach 203.0.113.44?  ");
    await userEvent.click(screen.getByRole("button", { name: "Send the question" }));

    expect(await findToast("Question sent to the team")).toBeInTheDocument();
    expect(api.called(askRoute)[0]?.body).toEqual({
      anchor_kind: "investigation",
      anchor_id: board.id,
      text: "Did WEB-01 reach 203.0.113.44?",
      for_kind: "team",
      for_user_id: null,
      requirement_id: null,
    });
    expect(screen.queryByRole("textbox", { name: "Question" })).not.toBeInTheDocument();
    await waitFor(() => expect(api.called("GET /intel/questions")).toHaveLength(2));
  });

  it("asks one person on the team", async () => {
    const api = renderQuestions({ [`POST /workspaces/:id/questions`]: onBoard });
    await openAsk();
    await pickTeamAndBoard();

    await userEvent.selectOptions(select("For"), await screen.findByRole("option", { name: person.name }));
    await userEvent.click(screen.getByRole("textbox", { name: "Question" }));
    await userEvent.paste("Can you pull the proxy logs?");
    await userEvent.click(screen.getByRole("button", { name: "Send the question" }));

    await waitFor(() =>
      expect(api.called(askRoute)[0]?.body).toMatchObject({ for_kind: "user", for_user_id: person.id }),
    );
  });

  it("refuses to send a question without a team and board", async () => {
    const api = renderQuestions();
    await openAsk();

    await userEvent.type(screen.getByRole("textbox", { name: "Question" }), "Is this related?");
    await userEvent.click(screen.getByRole("button", { name: "Send the question" }));

    expect(await findToast("Pick a team and a board, and write the question")).toBeInTheDocument();
    expect(api.called(askRoute)).toHaveLength(0);
  });

  it("refuses to send a blank question", async () => {
    const api = renderQuestions();
    await openAsk();
    await pickTeamAndBoard();

    await userEvent.type(screen.getByRole("textbox", { name: "Question" }), "   ");
    await userEvent.click(screen.getByRole("button", { name: "Send the question" }));

    expect(await findToast("Pick a team and a board, and write the question")).toBeInTheDocument();
    expect(api.called(askRoute)).toHaveLength(0);
  });

  it("clears the board and recipient when the team changes", async () => {
    renderQuestions();
    await openAsk();
    await pickTeamAndBoard();
    await userEvent.selectOptions(select("For"), await screen.findByRole("option", { name: person.name }));

    await userEvent.selectOptions(select("Blue team"), nth(workspaces, 1).id);

    expect(select("Board")).toHaveValue("");
    expect(select("For")).toHaveValue("team");
  });

  it("shows a load error in place of the team picker when the teams fail to load", async () => {
    renderQuestions({ "GET /workspaces": reply(500, { detail: "Server error" }) });

    await openAsk();

    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the blue teams");
    expect(error).toHaveTextContent("Server error");
    expect(screen.queryByRole("combobox", { name: "Blue team" })).not.toBeInTheDocument();
  });

  it("loads the teams again on Try again", async () => {
    const api = renderQuestions({ "GET /workspaces": failOnce(workspaces) });
    await openAsk();
    const error = await screen.findByTestId("load-error");

    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("option", { name: team.name })).toBeInTheDocument();
    expect(api.called("GET /workspaces")).toHaveLength(2);
  });

  it.each([
    ["open boards", "GET /intel/investigations", "Board", "Could not load the team's open boards"],
    ["people", "GET /workspaces/:id/questions/people", "For", "Could not load the team's people"],
  ])("shows a load error in place of the team's %s when they fail to load", async (_what, route, name, title) => {
    renderQuestions({ [route]: reply(500, { detail: "Server error" }) });
    await openAsk();

    await userEvent.selectOptions(select("Blue team"), team.id);

    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent(title);
    expect(error).toHaveTextContent("Server error");
    expect(screen.queryByRole("combobox", { name })).not.toBeInTheDocument();
  });

  it.each([
    {
      what: "open boards",
      route: "GET /intel/investigations",
      called: "GET /intel/investigations",
      then: boardsOf,
      option: `#${board.number} ${board.title}`,
    },
    {
      what: "people",
      route: "GET /workspaces/:id/questions/people",
      called: `GET /workspaces/${team.id}/questions/people`,
      then: peopleSample,
      option: person.name,
    },
  ])("loads the team's $what again on Try again", async ({ route, called, then, option }) => {
    const api = renderQuestions({ [route]: failOnce(then) });
    await openAsk();
    await userEvent.selectOptions(select("Blue team"), team.id);
    const error = await screen.findByTestId("load-error");

    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("option", { name: option })).toBeInTheDocument();
    expect(api.called(called)).toHaveLength(2);
  });

  it("keeps the panel open and says why when the question is refused", async () => {
    renderQuestions({ [`POST /workspaces/:id/questions`]: reply(409, { detail: "The board is closed" }) });
    await openAsk();
    await pickTeamAndBoard();

    await userEvent.type(screen.getByRole("textbox", { name: "Question" }), "Still there?");
    await userEvent.click(screen.getByRole("button", { name: "Send the question" }));

    expect(await findToast("The board is closed")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Question" })).toHaveValue("Still there?");
  });
});

describe("Intel questions: under a requirement", () => {
  it("files a question asked of every team under a requirement", async () => {
    const user = userEvent.setup({ delay: null });
    const second = nth(requirements, 1);
    const api = renderQuestions({ "GET /requirements": requirements, "POST /intel/questions": [onBoard] });
    await user.click(await screen.findByRole("button", { name: "Ask a team" }));
    await user.click(screen.getByRole("tab", { name: "Several teams, or all" }));

    await user.click(screen.getByRole("checkbox", { name: /^All / }));
    await user.type(screen.getByRole("textbox", { name: "Question for the teams" }), "Any beacons since Tuesday?");
    await user.selectOptions(await screen.findByRole("combobox", { name: "Requirement" }), `2. ${second.text}`);
    await user.click(screen.getByRole("button", { name: /^Ask all / }));

    await findToast(/^Question sent to 1 /);
    expect(api.called("POST /intel/questions")[0]!.body).toMatchObject({ requirement_id: second.id });
  });

  it("names the requirement a question is filed under", async () => {
    const first = nth(requirements, 0);
    renderQuestions({
      "GET /requirements": requirements,
      "GET /intel/questions": [{ ...onBoard, requirement_id: first.id }],
    });

    const card = await cardOf(onBoard);
    expect(await within(card).findByText(`For the requirement 1. ${first.text}`)).toBeInTheDocument();
  });
});

describe("Intel questions: several teams at once", () => {
  it("asks every team the same question", async () => {
    const user = userEvent.setup({ delay: null });
    const api = renderQuestions({ "POST /intel/questions": [onBoard, onObservable] });
    await user.click(await screen.findByRole("button", { name: "Ask a team" }));
    await user.click(screen.getByRole("tab", { name: "Several teams, or all" }));

    await user.click(screen.getByRole("checkbox", { name: /^All / }));
    await user.type(screen.getByRole("textbox", { name: "Question for the teams" }), "Seen 203.0.113.7?");
    await user.click(screen.getByRole("button", { name: /^Ask all / }));

    await findToast(/^Question sent to 2 /);
    expect(api.called("POST /intel/questions")[0]!.body).toEqual({
      text: "Seen 203.0.113.7?",
      workspace_ids: [],
      all_teams: true,
      requirement_id: null,
    });
  });

  it("asks only the teams picked, and not before one is", async () => {
    const user = userEvent.setup({ delay: null });
    const api = renderQuestions({ "POST /intel/questions": [onBoard] });
    await user.click(await screen.findByRole("button", { name: "Ask a team" }));
    await user.click(screen.getByRole("tab", { name: "Several teams, or all" }));
    await user.type(screen.getByRole("textbox", { name: "Question for the teams" }), "Seen 203.0.113.7?");
    expect(screen.getByRole("button", { name: /^Ask 0 / })).toBeDisabled();

    await user.click(screen.getByRole("checkbox", { name: team.name }));
    await user.click(screen.getByRole("button", { name: /^Ask 1 / }));

    await waitFor(() => expect(api.called("POST /intel/questions")).toHaveLength(1));
    expect((api.called("POST /intel/questions")[0]!.body as { workspace_ids: string[] }).workspace_ids).toEqual([
      team.id,
    ]);
  });

  it("shows the answers to one question asked of several teams together", async () => {
    const batch = [
      { ...onBoard, id: "qst_a", batch_id: "qbt_1", text: "Seen 203.0.113.7?" },
      { ...onObservable, id: "qst_b", batch_id: "qbt_1", text: "Seen 203.0.113.7?" },
    ];
    renderQuestions({ "GET /intel/questions": batch });

    const heading = await screen.findByText("Asked of 2 teams");

    expect(within(heading.closest("section")!).getAllByText("Seen 203.0.113.7?")).toHaveLength(2);
  });
});
