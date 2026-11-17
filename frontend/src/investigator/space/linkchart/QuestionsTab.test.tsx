import { useState, type ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ChartData, Evidence, ReturnedQuestions, TeamRequirement } from "@shared/types";
import { failOnce, nth, reply, type ApiCall } from "../../../test/render";
import evidence from "../../../test/fixtures/api/investigation-evidence.json";
import people from "../../../test/fixtures/api/workspace-question-people.json";
import requirementsSample from "../../../test/fixtures/api/team-requirements.json";
import type { ChartCtx } from "./chartCtx";
import { boardNo, campaignOf, ctxFor, me, recordedChart, recordedQuestions, renderAsLee, wsId } from "./chartTestKit";
import { QuestionsTab } from "./QuestionsTab";

const data = recordedChart();
const b1 = boardNo(data, 1);
const b5 = boardNo(data, 5);
const answeredForIntel = nth(recordedQuestions, 0);
const openForTeam = nth(recordedQuestions, 1);
const openForAlice = nth(recordedQuestions, 2);
const alice = nth(people.people, 0);
const askPath = `POST /workspaces/${wsId}/questions`;
const teamRequirements = requirementsSample as unknown as TeamRequirement[];

/** The tab with its anchor and Ask form held as the page holds them. */
function Tab({
  ctx,
  anchor = "",
  asking = null,
}: {
  ctx: ChartCtx;
  anchor?: string;
  asking?: string | null;
}): ReactElement {
  const [a, setA] = useState(anchor);
  const [ask, setAsk] = useState<string | null>(asking);
  return <QuestionsTab ctx={ctx} anchor={a} setAnchor={setA} asking={ask} setAsking={setAsk} />;
}

function renderTab(
  o: { ctx?: ChartCtx; anchor?: string; asking?: string | null; routes?: Record<string, unknown> } = {},
  who = me,
) {
  const ctx = o.ctx ?? ctxFor(recordedChart());
  const out = renderAsLee(<Tab ctx={ctx} anchor={o.anchor} asking={o.asking} />, { [askPath]: {}, ...o.routes }, who);
  return { ...out, ctx };
}

const status = (name: RegExp | string) =>
  within(screen.getByRole("group", { name: "Filter by status" })).getByRole("button", { name });
const audience = (name: string) =>
  within(screen.getByRole("group", { name: "Filter by who it is for" })).getByRole("button", { name });
const shownTexts = () => recordedQuestions.filter((q) => screen.queryByText(q.text)).map((q) => q.text);

/** A review of board #1's report that came back with these questions. */
function returned(questions: ReturnedQuestions["questions"], by: string | null = "Ivy Chen"): ReturnedQuestions {
  return {
    review_id: "rev_1",
    ttp_report_id: nth(b1.ttps, 2).id,
    investigation_id: b1.id,
    key: nth(b1.ttps, 2).key,
    stage: "Intel review",
    by,
    at: data.range.last,
    questions,
  };
}

describe("mind map questions", () => {
  it("offers Answer, Remove and Reopen today", () => {
    renderTab();
    fireEvent.click(status("All"));

    expect(screen.getAllByRole("button", { name: "Answer" }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("button", { name: "Remove" }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("button", { name: "Reopen" }).length).toBeGreaterThan(0);
  });

  it.each(["Answer", "Remove", "Reopen", "Ask a question"])(
    "is read-only as of a past date: no %s (regression: Answer, Remove and Reopen stayed)",
    (name) => {
      renderTab({ ctx: ctxFor(recordedChart(), { readOnly: true }) });
      fireEvent.click(status("All"));

      expect(screen.getAllByText(nth(recordedQuestions, 0).text).length).toBeGreaterThan(0);
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    },
  );

  it("disables Add question, and says why, when there is nothing to ask about (regression: it did nothing)", () => {
    const empty: ChartData = {
      ...recordedChart(),
      boards: [],
      observables: [],
      campaigns: [],
      groups: [],
      edges: [],
      suggestions: [],
    };

    renderTab({ ctx: ctxFor(empty, { questions: [] }), asking: "" });

    expect(screen.getByRole("button", { name: "Add question" })).toBeDisabled();
    expect(screen.getByText(/There is nothing on the chart to ask about yet/)).toBeInTheDocument();
  });
});

describe("asking a question", () => {
  const openForm = () => fireEvent.click(screen.getByRole("button", { name: "Ask a question" }));
  const type = (text: string) =>
    fireEvent.change(screen.getByRole("textbox", { name: "Question" }), { target: { value: text } });
  const add = () => fireEvent.click(screen.getByRole("button", { name: "Add question" }));

  it("opens the Ask form, and Close closes it", () => {
    renderTab();

    openForm();
    expect(screen.getByRole("textbox", { name: "Question" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    expect(screen.queryByRole("textbox", { name: "Question" })).not.toBeInTheDocument();
  });

  it("asks the team about a board, and closes the form", async () => {
    const { api, ctx } = renderTab();
    openForm();

    type("  Which account ran the RDP session?  ");
    fireEvent.change(screen.getByRole("combobox", { name: "About" }), { target: { value: `investigation:${b5.id}` } });
    add();

    expect(await screen.findByText("Question added")).toBeInTheDocument();
    expect(api.called(askPath)[0]?.body).toEqual({
      anchor_kind: "investigation",
      anchor_id: b5.id,
      text: "Which account ran the RDP session?",
      for_kind: "team",
      for_user_id: null,
      requirement_id: null,
    });
    expect(ctx.refresh).toHaveBeenCalled();
    expect(screen.queryByRole("textbox", { name: "Question" })).not.toBeInTheDocument();
  });

  it("files the question under a requirement, saying Management then sees it", async () => {
    const [req] = teamRequirements;
    const { api } = renderTab({ routes: { "GET /requirements": teamRequirements } });
    openForm();

    type("Any large uploads?");
    fireEvent.change(await screen.findByLabelText("Requirement"), { target: { value: req!.id } });
    expect(screen.getByText(/the question and where it stands show to /)).toBeInTheDocument();
    add();

    await waitFor(() => expect(api.called(askPath)[0]?.body).toMatchObject({ requirement_id: req!.id }));
  });

  it.each([
    ["one person", alice.id, { for_kind: "user", for_user_id: alice.id }],
    ["the Intel cell", "intel", { for_kind: "intel", for_user_id: null }],
  ])("asks %s", async (_case, to, recipient) => {
    const { api } = renderTab();
    openForm();
    await screen.findByRole("option", { name: `${alice.name} (Blue team 1)` });

    type("Is 203.0.113.44 known elsewhere?");
    fireEvent.change(screen.getByRole("combobox", { name: "For" }), { target: { value: to } });
    add();

    await waitFor(() => expect(api.called(askPath)).toHaveLength(1));
    expect(api.called(askPath)[0]?.body).toMatchObject(recipient);
  });

  it("names the people of the Intel cell by the organization's name for it", async () => {
    renderTab();
    openForm();

    expect(await screen.findByRole("option", { name: "Ian Walsh (Fusion cell)" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "The Fusion cell (anyone in the cell)" })).toBeInTheDocument();
  });

  it("asks about the first choice, the open campaign, when nothing is picked", async () => {
    const { api } = renderTab();
    openForm();

    type("Who else saw the lure?");
    add();

    await waitFor(() => expect(api.called(askPath)).toHaveLength(1));
    expect(api.called(askPath)[0]?.body).toMatchObject({ anchor_kind: "campaign", anchor_id: campaignOf(data).id });
  });

  it("asks about the item a details panel opened the form for", () => {
    renderTab({ asking: `investigation:${b5.id}` });

    expect(screen.getByRole("combobox", { name: "About" })).toHaveValue(`investigation:${b5.id}`);
  });

  it("asks for the question first", async () => {
    const { api } = renderTab();
    openForm();

    type("   ");
    add();

    expect((await screen.findAllByText("Write the question first")).length).toBeGreaterThan(0);
    expect(api.called(askPath)).toHaveLength(0);
  });

  it("keeps the question and the form when asking fails", async () => {
    const { ctx } = renderTab({ routes: { [askPath]: reply(403, { detail: "Only the team may ask here" }) } });
    openForm();

    type("Who else saw the lure?");
    add();

    expect(await screen.findByText("Only the team may ask here")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Question" })).toHaveValue("Who else saw the lure?");
    expect(ctx.refresh).not.toHaveBeenCalled();
  });

  it("keeps what was typed when the form is closed and opened again", () => {
    renderTab();
    openForm();

    type("Half a thought");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    openForm();

    expect(screen.getByRole("textbox", { name: "Question" })).toHaveValue("Half a thought");
  });

  it("says why the people to ask could not load, and still offers the team and the cell", async () => {
    renderTab({ routes: { "GET /workspaces/:ws/questions/people": reply(500, { detail: "People are offline" }) } });
    openForm();

    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the people to ask");
    expect(error).toHaveTextContent("People are offline");
    expect(screen.getByRole("option", { name: "Blue team 1 (anyone on the team)" })).toBeInTheDocument();
  });

  it("loads the people to ask again on Try again", async () => {
    const { api } = renderTab({ routes: { "GET /workspaces/:ws/questions/people": failOnce(people) } });
    openForm();

    fireEvent.click(within(await screen.findByTestId("load-error")).getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("option", { name: `${alice.name} (Blue team 1)` })).toBeInTheDocument();
    expect(api.called(`GET /workspaces/${wsId}/questions/people`)).toHaveLength(2);
    expect(screen.queryByTestId("load-error")).not.toBeInTheDocument();
  });
});

describe("filtering the questions", () => {
  it("counts each status, and shows the open ones first", () => {
    renderTab();

    expect(status("Open 3")).toHaveClass("on");
    expect(status("Answered 1")).toBeInTheDocument();
    expect(shownTexts()).toEqual([openForTeam.text, openForAlice.text, nth(recordedQuestions, 3).text]);
  });

  it("shows the answered ones", () => {
    renderTab();

    fireEvent.click(status("Answered 1"));

    expect(shownTexts()).toEqual([answeredForIntel.text]);
  });

  it("says when no question has the status", () => {
    renderTab();

    fireEvent.click(status("Can't answer 0"));

    expect(screen.getByText("No questions here.")).toBeInTheDocument();
  });

  it.each([
    ["For me or my team", [openForTeam, nth(recordedQuestions, 3)]],
    ["Everyone in Blue team 1", [openForTeam, nth(recordedQuestions, 3)]],
    ["Everyone in the Fusion cell", [answeredForIntel]],
  ])("filters by whom they are for: %s", (chip, expected) => {
    renderTab();
    fireEvent.click(status("All"));

    fireEvent.click(audience(chip));

    expect(shownTexts()).toEqual(expected.map((q) => q.text));
  });

  it("shows only the questions about one item, until Show all", () => {
    renderTab({ anchor: `investigation:${openForTeam.anchor.id}` });

    expect(screen.getByText(`#4 ${boardNo(data, 4).title}`, { selector: "b" })).toBeInTheDocument();
    expect(shownTexts()).toEqual([openForTeam.text]);
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));

    expect(shownTexts()).toHaveLength(3);
  });

  it("names an item no longer on the chart by the question's own label", () => {
    const closed = { ...recordedChart(), campaigns: [{ ...campaignOf(data), status: "closed" as const }] };

    renderTab({ ctx: ctxFor(closed), anchor: `campaign:${campaignOf(data).id}` });

    expect(screen.getByText(openForAlice.anchor.label, { selector: "b" })).toBeInTheDocument();
  });

  it("shows a failed load as an error with Try again", () => {
    const retryQuestions = vi.fn();
    renderTab({
      ctx: ctxFor(recordedChart(), {
        questions: [],
        questionsError: new Error("Questions are offline"),
        retryQuestions,
      }),
    });

    expect(screen.getByTestId("load-error")).toHaveTextContent("Could not load the questions");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retryQuestions).toHaveBeenCalled();
  });
});

describe("the people around the questions", () => {
  it("lets a lead remove anyone's open question", () => {
    renderTab();

    expect(screen.getAllByRole("button", { name: "Remove" })).toHaveLength(3);
  });

  it("lets anyone else remove only their own", () => {
    const ivy = {
      ...me,
      user: { ...me.user, id: nth(recordedQuestions, 3).asked_by.id! },
      workspaces: [{ ...nth(me.workspaces, 0), roles: ["investigator"] }],
    };

    renderTab({}, ivy);

    expect(screen.getAllByRole("button", { name: "Remove" })).toHaveLength(1);
  });

  it("falls back to the organization's words outside the team", () => {
    const outsider = { ...me, workspaces: [], org: { ...me.org, labels: { ...me.org.labels, intel_cell: "" } } };

    renderTab({}, outsider);

    expect(audience("Everyone in Blue team")).toBeInTheDocument();
    expect(audience("Everyone in the Intel cell")).toBeInTheDocument();
  });
});

describe("answering from the questions tab", () => {
  it("answers with the board's evidence, and reloads the chart", async () => {
    const live = (evidence as unknown as Evidence[]).map((e, i) =>
      i === 0 ? { ...e, tombstoned_at: data.range.last } : e,
    );
    const { api, ctx } = renderTab({
      routes: {
        "GET /investigations/:id/evidence": live,
        "POST /questions/:id/answer": { ...openForTeam, status: "answered" },
      },
    });
    const card = screen.getByText(openForTeam.text).closest<HTMLElement>(".qcard")!;

    fireEvent.click(within(card).getByRole("button", { name: "Answer" }));
    fireEvent.click(await within(card).findByRole("checkbox", { name: nth(live, 1).caption }));
    fireEvent.change(within(card).getByRole("textbox", { name: "Answer" }), { target: { value: "Yes, at 11:02" } });
    fireEvent.click(within(card).getByRole("button", { name: "Mark answered" }));

    await waitFor(() => expect(ctx.refresh).toHaveBeenCalled());
    expect(api.called(`POST /questions/${openForTeam.id}/answer`)[0]?.body).toEqual({
      status: "answered",
      answer: "Yes, at 11:02",
      evidence_ids: [nth(live, 1).id],
    });
    expect(within(card).queryByRole("checkbox", { name: nth(live, 0).caption })).not.toBeInTheDocument();
  });

  it("names evidence without a caption by its file, or as evidence", async () => {
    const [first, second] = evidence as unknown as Evidence[];
    renderTab({
      routes: {
        "GET /investigations/:id/evidence": [
          { ...first!, caption: "", filename: "proxy.pcap" },
          { ...second!, caption: "", filename: null },
        ],
      },
    });
    const card = screen.getByText(openForTeam.text).closest<HTMLElement>(".qcard")!;

    fireEvent.click(within(card).getByRole("button", { name: "Answer" }));

    expect(await within(card).findByRole("checkbox", { name: "proxy.pcap" })).toBeInTheDocument();
    expect(within(card).getByRole("checkbox", { name: "evidence" })).toBeInTheDocument();
  });

  /** The evidence route, failing the first load of the board `openForTeam` is about. */
  const evidenceFailingOnce = () => {
    const fail = failOnce(evidence, reply(500, { detail: "The evidence store is down" }));
    return (call: ApiCall, params: Record<string, string>) =>
      params.id === openForTeam.anchor.id ? fail(call, params) : evidence;
  };
  const answerOpenForTeam = (): HTMLElement => {
    const card = screen.getByText(openForTeam.text).closest<HTMLElement>(".qcard")!;
    fireEvent.click(within(card).getByRole("button", { name: "Answer" }));
    return card;
  };

  it("says in the answer form why the board's evidence could not load, and can still answer", async () => {
    renderTab({ routes: { "GET /investigations/:id/evidence": evidenceFailingOnce() } });

    const card = answerOpenForTeam();

    const error = await within(card).findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the board's evidence");
    expect(error).toHaveTextContent("The evidence store is down");
    expect(within(card).getByRole("button", { name: "Mark answered" })).toBeEnabled();
  });

  it("loads the board's evidence again on Try again", async () => {
    renderTab({ routes: { "GET /investigations/:id/evidence": evidenceFailingOnce() } });
    const card = answerOpenForTeam();

    fireEvent.click(within(await within(card).findByTestId("load-error")).getByRole("button", { name: "Try again" }));

    const caption = nth(evidence as unknown as Evidence[], 0).caption;
    expect(await within(card).findByRole("checkbox", { name: caption })).toBeInTheDocument();
    expect(within(card).queryByTestId("load-error")).not.toBeInTheDocument();
  });

  it("selects a question's item on the chart", () => {
    const { ctx } = renderTab();

    fireEvent.click(screen.getByRole("button", { name: openForAlice.anchor.label }));

    expect(ctx.select).toHaveBeenCalledWith({ kind: "group", id: openForAlice.anchor.id });
  });
});

describe("questions a review sent back", () => {
  const routes = (r: ReturnedQuestions[]) => ({ "GET /workspaces/:ws/questions/returned": r });

  it("offers the questions not tracked yet, and adds one for the team", async () => {
    const review = returned([
      { text: "Which proxy logged the beacon?", added: false },
      { text: "Was the archive opened?", added: true },
    ]);
    const { api, ctx } = renderTab({ routes: routes([review]) });

    expect(await screen.findByText(/came back from Intel review \(Ivy Chen\) with a question\./)).toBeInTheDocument();
    expect(screen.queryByText("“Was the archive opened?”")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add" }));

    expect(await screen.findByText("Added to the team's questions")).toBeInTheDocument();
    expect(api.called(askPath)[0]?.body).toEqual({
      anchor_kind: "investigation",
      anchor_id: b1.id,
      text: "Which proxy logged the beacon?",
      for_kind: "team",
      review_id: review.review_id,
    });
    expect(ctx.refresh).toHaveBeenCalled();
    await waitFor(() => expect(api.called(`GET /workspaces/${wsId}/questions/returned`)).toHaveLength(2));
  });

  it("adds a question once when Add is clicked again before the list reloads (regression: each click added one)", async () => {
    const reviews = vi
      .fn()
      .mockReturnValueOnce([returned([{ text: "Which proxy?", added: false }])])
      .mockReturnValue(new Promise(() => undefined));
    const { api } = renderTab({ routes: { "GET /workspaces/:ws/questions/returned": reviews } });
    const add = await screen.findByRole("button", { name: "Add" });

    fireEvent.click(add);
    fireEvent.click(add);
    await waitFor(() => expect(api.called(`GET /workspaces/${wsId}/questions/returned`).length).toBeGreaterThan(1));
    fireEvent.click(add);

    expect(api.called(askPath)).toHaveLength(1);
    expect(add).toBeDisabled();
  });

  it("counts several questions, without a reviewer's name when there is none", async () => {
    renderTab({
      routes: routes([
        returned(
          [
            { text: "One?", added: false },
            { text: "Two?", added: false },
          ],
          null,
        ),
      ]),
    });

    expect(await screen.findByText(/came back from Intel review with 2 questions\./)).toBeInTheDocument();
  });

  it("leaves out a review whose questions are all tracked", async () => {
    const { api } = renderTab({ routes: routes([returned([{ text: "Done?", added: true }])]) });

    await waitFor(() => expect(api.called(`GET /workspaces/${wsId}/questions/returned`)).toHaveLength(1));
    expect(screen.queryByText(/came back from/)).not.toBeInTheDocument();
  });

  it("says why a question could not be added", async () => {
    renderTab({
      routes: {
        ...routes([returned([{ text: "Which proxy?", added: false }])]),
        [askPath]: reply(409, { detail: "Already added" }),
      },
    });

    fireEvent.click(await screen.findByRole("button", { name: "Add" }));

    expect(await screen.findByText("Already added")).toBeInTheDocument();
  });

  it("says why the questions reviews sent back could not load", async () => {
    renderTab({ routes: { "GET /workspaces/:ws/questions/returned": reply(500, { detail: "Reviews are offline" }) } });

    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the questions reviews sent back");
    expect(error).toHaveTextContent("Reviews are offline");
  });

  it("loads the questions reviews sent back again on Try again", async () => {
    const answer = failOnce([returned([{ text: "Which proxy?", added: false }])]);
    renderTab({ routes: { "GET /workspaces/:ws/questions/returned": answer } });

    fireEvent.click(within(await screen.findByTestId("load-error")).getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("“Which proxy?”")).toBeInTheDocument();
    expect(screen.queryByTestId("load-error")).not.toBeInTheDocument();
  });

  it("is not offered in the past", async () => {
    const { api } = renderTab({
      ctx: ctxFor(recordedChart(), { readOnly: true }),
      routes: routes([returned([{ text: "Which proxy?", added: false }])]),
    });

    await waitFor(() => expect(api.called(`GET /workspaces/${wsId}/questions/returned`)).toHaveLength(1));
    expect(screen.queryByText(/came back from/)).not.toBeInTheDocument();
  });
});
