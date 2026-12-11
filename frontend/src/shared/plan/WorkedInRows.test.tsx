// Where a question and its technical questions are worked, on the page of its investigation plan (SPEC 2.21): the
// question's investigations beside its answer, and the one that each technical question is worked in. The cards a result
// cites are in CiteCards.test.tsx.
import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { InvestigationPlan, PlanQuestionInvestigation, TechQuestion } from "@shared/types";
import { held } from "../../test/held";
import {
  investigationPlan,
  RECORDED,
  techAnswer,
  techQuestion,
  techSource,
  techStep,
} from "../../test/investigationPlan";
import { hypothesis, question, UNBROKEN, worked } from "../../test/planList";
import { emitLive, latestToast, mockApi, renderPage, reply } from "../../test/render";
import requirements from "../../test/fixtures/api/workspace-plan-requirements.json";
import type { StartFrom } from "./listData";
import { AT, decider, hunter, PLAN, source } from "./planTestKit";
import { editTech, editor, entryBox, grid, openQuestion, PQ, ROW, ROWS, sentOnce, techRow } from "./techTestKit";
import { InvestigationPlanPage } from "./InvestigationPlanPage";

const ONE = worked({ id: "inv_1", number: 1, title: "Finance workstation beaconing", ttp_reports: 2 });
const TWO = worked({ id: "inv_2", number: 2, title: "Suspicious scheduled task", status: "closed" });
const TEXT = "Any archives?";

/** An investigation plan that these investigations work. */
function planOf(
  investigations: PlanQuestionInvestigation[],
  rows: TechQuestion[] = [],
  o: Partial<InvestigationPlan> = {},
): InvestigationPlan {
  return investigationPlan(rows, {
    question: question({ id: PQ, text: "Are there other archives?", investigations }),
    ...o,
  });
}

function row(o: Partial<TechQuestion> = {}): TechQuestion {
  return techQuestion({ id: "prw_1", text: TEXT, sources: [], ...o });
}

/** A technical question with a result that cites these cards. */
function citing(inv: PlanQuestionInvestigation, ...cards: string[]): TechQuestion {
  const step = techStep({ outcome: "found", cards: cards.map((label) => ({ id: `crd_${label}`, label })) });
  return row({ investigation: inv, sources: [techSource({ steps: [step] })] });
}

const panel = async () => within(await screen.findByRole("region", { name: /^Investigations/ }));
const opener = (name: string) => within(techRow(TEXT)).getByRole("button", { name });
const WORK = "Work it in an investigation";
const CHANGE = "Change the investigation";
const WORKED = "Worked in #1 Finance workstation beaconing";
const items = () =>
  within(document.querySelector<HTMLElement>(".menu")!)
    .getAllByRole("button")
    .map((b) => b.textContent);
const choose = (name: string) =>
  userEvent.click(within(document.querySelector<HTMLElement>(".menu")!).getByRole("button", { name }));
const PUT = `PUT ${ROW}/investigation`;
const PUT_AT = `PUT ${AT}/rows/prw_1/investigation`;

/** The page, where an investigation can be started from it. */
function openStarting(plan: InvestigationPlan, onStart: (from: StartFrom) => void) {
  const api = mockApi({ [`GET ${ROWS}`]: plan, [`GET ${PLAN}/requirements`]: requirements });
  renderPage(<InvestigationPlanPage source={{ ...source, onStart }} pqId={PQ} />, { me: hunter });
  return api;
}

describe("The investigations that work a question, on its page", () => {
  it("are links, those still being worked first, each with where it stands and its TTP reports", async () => {
    openQuestion({ plan: planOf([TWO, ONE]) });

    const list = within((await panel()).getByRole("list", { name: "Investigations that work it" }));
    const [first, second] = list.getAllByRole("listitem");
    expect(first).toHaveTextContent("#1 Finance workstation beaconingOpen · 2 TTP reports");
    expect(second).toHaveTextContent("#2 Suspicious scheduled taskClosed");
    expect(list.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/i/inv_1", "/i/inv_2"]);
    expect((await panel()).getByText("2", { selector: ".badge" })).toBeInTheDocument();
  });

  it("says that a question can be answered without one, when there are none", async () => {
    openQuestion({ plan: planOf([]) });

    expect(
      (await panel()).getByText("None yet. A question can be answered without an investigation."),
    ).toBeInTheDocument();
    expect((await panel()).queryByRole("list")).not.toBeInTheDocument();
  });

  it("shows up to four", async () => {
    const four = Array.from({ length: 4 }, (_, i) => worked({ id: `inv_${i}`, number: i + 1 }));
    openQuestion({ plan: planOf(four) });

    expect((await panel()).getAllByRole("link")).toHaveLength(4);
    expect((await panel()).queryByRole("button", { name: /^Show all/ })).not.toBeInTheDocument();
  });

  it("shows the first three of ten until all are asked for", async () => {
    const ten = Array.from({ length: 10 }, (_, i) => worked({ id: `inv_${i}`, number: i + 1, title: UNBROKEN }));
    openQuestion({ plan: planOf(ten) });

    expect((await panel()).getAllByRole("link")).toHaveLength(3);
    await userEvent.click((await panel()).getByRole("button", { name: "Show all 10" }));
    expect((await panel()).getAllByRole("link")).toHaveLength(10);
    await userEvent.click((await panel()).getByRole("button", { name: "Show fewer" }));
    expect((await panel()).getAllByRole("link")).toHaveLength(3);
  });

  it("are shown to Management, who starts and links none", async () => {
    openQuestion({ plan: planOf([ONE], [row({ investigation: ONE })], { works: false }), me: decider });

    expect((await panel()).getByRole("link")).toHaveTextContent("#1 Finance workstation beaconing");
    expect((await panel()).queryByRole("button")).not.toBeInTheDocument();
    expect(within(techRow(TEXT)).getByRole("link", { name: WORKED })).toHaveAttribute("href", "/i/inv_1");
    expect(within(techRow(TEXT)).queryByRole("button")).not.toBeInTheDocument();
  });

  it("say to Management that there is none to show, and nothing of a technical question's", async () => {
    openQuestion({ plan: planOf([], [row()], { works: false }), me: decider });

    expect(
      (await panel()).getByText("None to show. A question can be answered without an investigation."),
    ).toBeInTheDocument();
    expect(techRow(TEXT)).not.toHaveTextContent(/investigation/i);
  });

  it("can be linked by the team, where no investigation is started", async () => {
    const now = planOf([]);
    const api = openQuestion({
      plan: now,
      routes: {
        [`GET ${PLAN}/investigations`]: [ONE, TWO],
        [`PUT ${PLAN}/questions/:id/investigations`]: now.question,
      },
    });
    expect((await panel()).queryByRole("button", { name: "Start an investigation" })).not.toBeInTheDocument();

    await userEvent.click((await panel()).getByRole("button", { name: "Link an investigation" }));
    const dialog = within(screen.getByRole("dialog", { name: "Link investigations to this question" }));
    await userEvent.click(await dialog.findByRole("checkbox", { name: "#1 Finance workstation beaconing" }));
    expect(dialog.queryByRole("status")).not.toBeInTheDocument();
    await userEvent.click(dialog.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(sentOnce(api, `PUT ${AT}/questions/${PQ}/investigations`)).toEqual({ add: ["inv_1"], remove: [] });
    expect((await panel()).getByRole("button", { name: "Link an investigation" })).toHaveFocus();
  });

  it("say what unlinking one takes with it", async () => {
    openQuestion({ plan: planOf([ONE]), routes: { [`GET ${PLAN}/investigations`]: [ONE, TWO] } });
    await userEvent.click((await panel()).getByRole("button", { name: "Link an investigation" }));

    const dialog = within(screen.getByRole("dialog"));
    await userEvent.click(await dialog.findByRole("checkbox", { name: "#1 Finance workstation beaconing" }));

    expect(dialog.getByRole("status")).toHaveTextContent(
      "An investigation that is unlinked no longer works the question's technical questions, and their results no " +
        "longer cite its cards.",
    );
  });

  it("can be started from the question, with the hypothesis it sits under", async () => {
    const onStart = vi.fn();
    const plan = planOf([], [], { hypothesis: hypothesis({ text: "They pack files first" }) });
    openStarting(plan, onStart);

    await userEvent.click((await panel()).getByRole("button", { name: "Start an investigation" }));

    expect(onStart).toHaveBeenCalledExactlyOnceWith({ q: plan.question, hypothesis: "They pack files first" });
  });

  it("are beside the answer, in boxes of their own", async () => {
    openQuestion({ plan: RECORDED.hunter });

    const box = (await screen.findByRole("region", { name: /^Investigations/ })).parentElement;
    expect(within(box!).getAllByRole("region")).toHaveLength(2);
  });

  it("can't be changed once the question has left the plan", async () => {
    let gone = false;
    const { reload } = openQuestion({
      plan: () => (gone ? reply(404, { detail: "The question was not found" }) : planOf([ONE], [row()])),
    });
    await panel();

    gone = true;
    await reload();

    expect(await screen.findByText("This question is no longer on the plan.")).toBeInTheDocument();
    expect((await panel()).getByRole("link")).toBeInTheDocument();
    expect((await panel()).queryByRole("button")).not.toBeInTheDocument();
    expect(within(techRow(TEXT)).queryByRole("button", { name: WORK })).not.toBeInTheDocument();
  });
});

describe("The investigation that works a technical question", () => {
  it("is a link on its row, which says more in its tooltip", async () => {
    openQuestion({ plan: planOf([ONE], [row({ investigation: ONE })]) });
    await grid();

    const link = within(techRow(TEXT)).getByRole("link", { name: WORKED });
    expect(link).toHaveAttribute("href", "/i/inv_1");
    expect(link).toHaveAttribute("title", "#1 Finance workstation beaconing · Open · 2 TTP reports");
  });

  it("is chosen from the question's, without opening the row", async () => {
    let now = planOf([TWO, ONE], [row()]);
    const api = openQuestion({
      plan: () => now,
      routes: { [PUT]: () => (now = planOf([TWO, ONE], [row({ investigation: ONE })])).rows[0] },
    });
    await grid();

    await userEvent.click(opener(WORK));
    expect(items()).toEqual([
      "Worked in: #1 Finance workstation beaconing",
      "Worked in: #2 Suspicious scheduled task",
      "Worked in: None",
      "Link an investigation",
    ]);
    expect(screen.getByRole("button", { name: "Worked in: None" })).toHaveAttribute("aria-pressed", "true");
    await choose("Worked in: #1 Finance workstation beaconing");

    expect(await within(techRow(TEXT)).findByRole("link", { name: WORKED })).toBeInTheDocument();
    expect(sentOnce(api, PUT_AT)).toEqual({ investigation_id: "inv_1" });
    expect(latestToast()).toHaveTextContent("Worked in #1");
    expect(opener(CHANGE)).toHaveFocus();
  });

  it("is changed, or taken off, from the same place", async () => {
    const api = openQuestion({ plan: planOf([ONE, TWO], [row({ investigation: ONE })]), routes: { [PUT]: row() } });
    await grid();

    await userEvent.click(opener(CHANGE));
    expect(screen.getByRole("button", { name: /^Worked in: #1/ })).toHaveAttribute("aria-pressed", "true");
    await choose("Worked in: None");
    await waitFor(() => expect(latestToast()).toHaveTextContent("Worked in none now"));
    await userEvent.click(opener(CHANGE));
    await choose("Worked in: #2 Suspicious scheduled task");
    await waitFor(() => expect(latestToast()).toHaveTextContent("Worked in #2"));

    expect(api.called(PUT_AT).map((c) => c.body)).toEqual([{ investigation_id: null }, { investigation_id: "inv_2" }]);
  });

  it("sends nothing when the one it is in is chosen again", async () => {
    const api = openQuestion({ plan: planOf([ONE], [row({ investigation: ONE })]) });
    await grid();

    await userEvent.click(opener(CHANGE));
    await choose("Worked in: #1 Finance workstation beaconing");

    expect(api.called(PUT_AT)).toEqual([]);
  });

  it("is started from it, or linked, while the question has none", async () => {
    const onStart = vi.fn();
    const plan = planOf([], [row()], { hypothesis: hypothesis({ text: "They pack files first" }) });
    const api = openStarting(plan, onStart);
    await grid();

    await userEvent.click(opener(WORK));
    expect(items()).toEqual(["Start an investigation", "Link an investigation"]);
    await choose("Start an investigation");

    const [started] = onStart.mock.calls[0] as [StartFrom];
    expect(started).toMatchObject({ q: { id: PQ }, hypothesis: "They pack files first" });
    expect(started.row).toMatchObject({ id: "prw_1", text: TEXT });
    expect(api.unmatched).toEqual([]);
  });

  it("is not started from one that is worked already, which leaves its investigation first", async () => {
    openStarting(planOf([ONE], [row({ investigation: ONE })]), vi.fn());
    await grid();

    await userEvent.click(opener(CHANGE));

    expect(items()).toEqual([
      "Worked in: #1 Finance workstation beaconing",
      "Worked in: None",
      "Link an investigation",
    ]);
  });

  it("opens the dialog that links another to the question", async () => {
    openQuestion({ plan: planOf([], [row()]), routes: { [`GET ${PLAN}/investigations`]: [ONE] } });
    await grid();

    await userEvent.click(opener(WORK));
    await choose("Link an investigation");

    expect(screen.getByRole("dialog", { name: "Link investigations to this question" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(opener(WORK)).toHaveFocus();
  });

  it("isn't asked for once the technical question is answered, and is still shown when there is one", async () => {
    const rows = [
      row({ ...techAnswer("None.") }),
      row({ id: "prw_2", text: "Any uploads?", investigation: ONE, ...techAnswer("None.") }),
    ];
    openQuestion({ plan: planOf([ONE], rows) });
    await grid();

    expect(within(techRow(TEXT)).queryByRole("button", { name: WORK })).not.toBeInTheDocument();
    expect(within(techRow("Any uploads?")).getByRole("link", { name: WORKED })).toBeInTheDocument();
    expect(within(techRow("Any uploads?")).getByRole("button", { name: CHANGE })).toBeInTheDocument();
  });

  it("stays as it was when it can't be changed, and says why", async () => {
    openQuestion({
      plan: planOf([ONE], [row()]),
      routes: { [PUT]: reply(409, { detail: "Link the investigation to the question first" }) },
    });
    await grid();

    await userEvent.click(opener(WORK));
    await choose("Worked in: #1 Finance workstation beaconing");

    await waitFor(() => expect(latestToast()).toHaveTextContent("Link the investigation to the question first"));
    expect(within(techRow(TEXT)).queryByRole("link")).not.toBeInTheDocument();
  });

  it("is chosen once, however often it is pressed", async () => {
    const slow = held(row({ investigation: ONE }));
    openQuestion({ plan: planOf([ONE], [row()]), routes: { [PUT]: slow.handler } });
    await grid();

    for (let i = 0; i < 2; i++) {
      await userEvent.click(opener(WORK));
      await choose("Worked in: #1 Finance workstation beaconing");
    }

    expect(slow.calls).toHaveLength(1);
    slow.release(0);
    await waitFor(() => expect(latestToast()).toHaveTextContent("Worked in #1"));
  });

  it("asks before it goes when its results cite cards there, and keeps it on Cancel", async () => {
    const api = openQuestion({
      plan: planOf([ONE, TWO], [citing(ONE, "a", "b")]),
      routes: { [PUT]: citing(TWO) },
    });
    await grid();

    await userEvent.click(opener(CHANGE));
    await choose("Worked in: None");
    const asks = screen.getByRole("dialog", { name: "Take this technical question out of #1?" });
    expect(asks).toHaveTextContent(
      "Its results cite 2 cards on #1. The cards stay there, and its results no longer cite them.",
    );
    expect(within(asks).getByRole("button", { name: "Take it out" })).toBeInTheDocument();
    await userEvent.click(within(asks).getByRole("button", { name: "Cancel" }));
    expect(api.called(PUT_AT)).toEqual([]);

    await userEvent.click(opener(CHANGE));
    await choose("Worked in: #2 Suspicious scheduled task");
    await userEvent.click(screen.getByRole("button", { name: "Work it in #2" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(sentOnce(api, PUT_AT)).toEqual({ investigation_id: "inv_2" });
  });

  it("keeps asking, with the reason, when it can't go", async () => {
    openQuestion({
      plan: planOf([ONE, TWO], [citing(ONE, "a")]),
      routes: { [PUT]: reply(404, { detail: "The technical question was not found" }) },
    });
    await grid();

    await userEvent.click(opener(CHANGE));
    await choose("Worked in: None");
    await userEvent.click(screen.getByRole("button", { name: "Take it out" }));

    expect(
      await within(screen.getByRole("dialog")).findByText("The technical question was not found"),
    ).toBeInTheDocument();
  });

  it("is chosen by the keyboard alone", async () => {
    const api = openQuestion({ plan: planOf([ONE], [row()]), routes: { [PUT]: row({ investigation: ONE }) } });
    await grid();

    opener(WORK).focus();
    await userEvent.keyboard("{Enter}");
    await userEvent.tab();
    expect(screen.getByRole("button", { name: /^Worked in: #1/ })).toHaveFocus();
    await userEvent.keyboard("{Enter}");

    await waitFor(() => expect(sentOnce(api, PUT_AT)).toEqual({ investigation_id: "inv_1" }));
    expect(document.activeElement).toHaveAttribute("aria-describedby");
  });
});

describe("A live update about the investigations, in the middle of something", () => {
  it("leaves the technical question that is being edited as it is", async () => {
    let now = planOf([ONE], [row()]);
    const { reload } = openQuestion({ plan: () => now });
    await grid();
    const words = within(await editTech(TEXT)).getByRole("textbox", { name: "Technical question 1" });
    await userEvent.type(words, " And when?");

    now = planOf([ONE], [row({ investigation: ONE })]);
    await reload();

    expect(within(editor()).getByRole("textbox", { name: "Technical question 1" })).toHaveValue(`${TEXT} And when?`);
    expect(editor()).not.toHaveTextContent("Somebody changed this technical question");
  });

  it("keeps the focus in the line at the foot", async () => {
    let now = planOf([], [row()]);
    const { reload } = openQuestion({ plan: () => now });
    await grid();
    await userEvent.type(entryBox("Technical question"), "And then?");

    now = planOf([ONE], [row({ investigation: ONE })]);
    await reload();

    expect(await within(techRow(TEXT)).findByRole("link", { name: WORKED })).toBeInTheDocument();
    expect(entryBox("Technical question")).toHaveFocus();
    expect(entryBox("Technical question")).toHaveValue("And then?");
  });

  it.each([
    { change: "a TTP report on one of them", type: "ttp", data: {}, reads: 2 },
    { change: "one of them closing", type: "status", data: {}, reads: 2 },
    { change: "the title of one of them", type: "board", data: {}, reads: 2 },
    { change: "a card that a result cites", type: "card", data: { card_id: "crd_a" }, reads: 2 },
    { change: "another card", type: "card", data: { card_id: "crd_z" }, reads: 1 },
    { change: "what else is on one of them", type: "evidence", data: {}, reads: 1 },
  ])("reads the page $reads time(s) in all after $change", async ({ type, data, reads }) => {
    const api = openQuestion({ plan: planOf([ONE], [citing(ONE, "a")]) });
    await grid();

    await waitFor(() => emitLive("inv:inv_1", type, data));
    await new Promise((settle) => window.setTimeout(settle, 400)); // past the 150 ms debounce

    expect(api.called(`GET ${AT}/questions/${PQ}/rows`)).toHaveLength(reads);
  });

  it("is heard from twenty investigations, as each one followed costs the server, and from no more", async () => {
    const many = Array.from({ length: 25 }, (_, n) => worked({ id: `inv_${n + 1}`, number: n + 1 }));
    openQuestion({ plan: planOf(many) });
    await grid();

    await waitFor(() => emitLive("inv:inv_20", "status"));
    expect(() => emitLive("inv:inv_21", "status")).toThrow("No open live stream");
  });
});
