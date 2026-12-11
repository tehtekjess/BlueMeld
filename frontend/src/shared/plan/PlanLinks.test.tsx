// The investigations that work a team's questions, on its plan (SPEC 2.21): on each question's row, the dialog that
// links them, and the ones that serve no question.
import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { PlanInvestigation, PlanList, PlanQuestion } from "@shared/types";
import { held } from "../../test/held";
import { failOnce, latestToast, mockApi, renderPage, reply } from "../../test/render";
import {
  answered,
  deciderPlanList,
  hypothesis,
  planList,
  question,
  reopened,
  underRequirement,
  UNBROKEN,
  worked,
} from "../../test/planList";
import { asked, AT, byPriority, decider, hunter, loaded, openLists, openMenu, pick, PLAN, source } from "./planTestKit";
import { PlanLists } from "./PlanLists";

const h = hypothesis({ text: "The actor keeps a way in" });
const LINK_ROUTE = `${PLAN}/questions/:id/investigations`;

function ask(o: Partial<PlanQuestion> = {}): PlanQuestion {
  return question({ id: "pqn_q", text: "Any others?", hypothesis_id: h.id, ...o });
}

function inv(number: number, o: Partial<PlanInvestigation> = {}): PlanInvestigation {
  return { id: `inv_${number}`, number, title: `Beacon ${number}`, status: "open", ...o };
}

/** A plan whose only question is `q`. */
function planOf(q: PlanQuestion, o: Partial<PlanList> = {}): PlanList {
  return planList({ hypotheses: [h], questions: [q], unlinked: [], ...o });
}

const workers = () => screen.queryByRole("list", { name: "Investigations that work it" });
const names = (list: HTMLElement) =>
  within(list)
    .getAllByRole("link")
    .map((a) => a.textContent);
const dialog = () => within(screen.getByRole("dialog"));
const gone = () => waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
const save = () => dialog().getByRole("button", { name: "Save" });
const tick = (name: string) => userEvent.click(dialog().getByRole("checkbox", { name }));

describe("The investigations that work a question", () => {
  it("shows each as a link to its page, with where it stands and its TTP reports", async () => {
    const first = worked({ id: "inv_1", number: 1, title: "Beacon", ttp_reports: 2 });
    const second = worked({ id: "inv_2", number: 2, title: "Scheduled task", status: "closed" });
    openLists({ list: planOf(ask({ investigations: [first, second] })) });
    await loaded();

    const list = within(asked("Any others?")).getByRole("list", { name: "Investigations that work it" });
    expect(names(list)).toEqual(["#1 Beacon", "#2 Scheduled task"]);
    expect(within(list).getByRole("link", { name: "#1 Beacon" })).toHaveAttribute("href", "/i/inv_1");
    expect(within(list).getAllByRole("listitem")[0]).toHaveTextContent("Open · 2 TTP reports");
    expect(within(list).getAllByRole("listitem")[1]).toHaveTextContent("Closed");
  });

  it("says nothing of a question that none works", async () => {
    openLists({ list: planOf(ask()) });
    await loaded();

    expect(workers()).not.toBeInTheDocument();
    expect(asked("Any others?")).not.toHaveTextContent("Investigation");
  });

  it("shows up to three, and of ten the first two until the rest are asked for", async () => {
    const ten = Array.from({ length: 10 }, (_, i) => worked({ id: `inv_${i}`, number: i + 1, title: UNBROKEN }));
    const api = openLists({ list: planOf(ask({ investigations: ten.slice(0, 3) })) });
    await loaded();
    expect(names(workers()!)).toHaveLength(3);
    expect(screen.queryByRole("button", { name: /more$/ })).not.toBeInTheDocument();
    api.unmount();

    openLists({ list: planOf(ask({ investigations: ten })) });
    await loaded();
    expect(names(workers()!)).toHaveLength(2);
    // what is cut off can still be read
    expect(within(workers()!).getAllByRole("link")[0]).toHaveAttribute("title", `#1 ${UNBROKEN}`);
    await userEvent.click(screen.getByRole("button", { name: "and 8 more" }));
    expect(names(workers()!)).toHaveLength(10);
    await userEvent.click(screen.getByRole("button", { name: "Show fewer" }));
    expect(names(workers()!)).toHaveLength(2);
  });

  it.each([
    { what: "worked in an open one", q: ask({ investigations: [worked()] }), badge: "In progress" },
    { what: "reopened and worked again", q: ask({ ...reopened(), investigations: [worked()] }), badge: "Reopened" },
    { what: "worked in a closed one", q: ask({ investigations: [worked({ status: "closed" })] }), badge: "Open" },
    { what: "answered", q: ask({ ...answered(), investigations: [worked()] }), badge: "Answered" },
  ])("$what, a question reads $badge", async ({ q, badge }) => {
    openLists({ list: planOf(q) });
    await loaded();

    expect(within(asked("Any others?")).getByText(badge, { selector: ".badge" })).toBeInTheDocument();
  });

  it("shows them by priority too, and as they change", async () => {
    let q = ask();
    const api = openLists({ list: () => planOf(q), me: hunter });
    await loaded();
    await byPriority();
    expect(workers()).not.toBeInTheDocument();

    q = ask({ investigations: [worked({ number: 4, title: "Kerberoasting" })] });
    await api.reload();

    expect(await screen.findByRole("link", { name: "#4 Kerberoasting" })).toBeInTheDocument();
    expect(within(asked("Any others?")).getByText("In progress")).toBeInTheDocument();
  });

  it("calls them what the organization does", async () => {
    const me = {
      ...hunter,
      org: { ...hunter.org, labels: { ...hunter.org.labels, investigation: "Case", investigations: "Cases" } },
    };
    openLists({
      list: planOf(ask({ investigations: [worked()] }), { unlinked: [inv(1)] }),
      me,
      onStart: vi.fn(),
    });
    await loaded();

    expect(asked("Any others?")).toHaveTextContent("Case:");
    expect((await openMenu("Any others?")).slice(0, 2)).toEqual(["Start a case", "Link a case"]);
    expect(screen.getByRole("heading", { name: "Cases not linked to a question" })).toBeInTheDocument();
  });
});

describe("Starting an investigation from a question", () => {
  it("hands over the question and the hypothesis it sits under", async () => {
    const onStart = vi.fn();
    const q = ask();
    openLists({ list: planOf(q), onStart });
    await loaded();

    await pick("Any others?", "Start an investigation");

    expect(onStart).toHaveBeenCalledWith({ q, hypothesis: h.text });
  });

  it("hands over the question alone when it sits under a requirement", async () => {
    const onStart = vi.fn();
    const q = ask({ hypothesis_id: null, ...underRequirement(1) });
    openLists({ list: planOf(q), onStart });
    await loaded();

    await pick("Any others?", "Start an investigation");

    expect(onStart).toHaveBeenCalledWith({ q, hypothesis: undefined });
  });
});

describe("Linking a question to investigations", () => {
  const BOARDS = [inv(3), inv(2, { status: "closed" }), inv(1)];
  const linked = ask({ investigations: [worked({ id: "inv_1", number: 1 })] });

  async function openLinking(q: PlanQuestion = linked, routes: Record<string, unknown> = {}) {
    const api = openLists({
      list: planOf(q),
      routes: { [`GET ${PLAN}/investigations`]: BOARDS, [`PUT ${LINK_ROUTE}`]: q, ...routes },
    });
    await loaded();
    await pick("Any others?", "Link an investigation");
    return api;
  }

  it("ticks the ones linked, and sends only what was changed", async () => {
    const api = await openLinking();

    expect(await dialog().findByRole("checkbox", { name: "#1 Beacon 1" })).toBeChecked();
    expect(dialog().getByText("Any others?")).toBeInTheDocument();
    expect(within(dialog().getByRole("group", { name: "Closed" })).getByRole("checkbox")).not.toBeChecked();
    expect(save()).toBeDisabled(); // nothing to save yet
    await tick("#1 Beacon 1");
    await tick("#3 Beacon 3");
    await userEvent.click(save());

    await gone();
    expect(api.called(`PUT ${AT}/questions/pqn_q/investigations`).map((c) => c.body)).toEqual([
      { add: ["inv_3"], remove: ["inv_1"] },
    ]);
    expect(latestToast()).toHaveTextContent("Links saved");
    expect(within(asked("Any others?")).getByRole("button", { name: "More actions" })).toHaveFocus();
  });

  it("waits while they load, and says so when they can't be", async () => {
    const boards = held(BOARDS);
    const api = await openLinking(linked, { [`GET ${PLAN}/investigations`]: boards.handler });
    expect(dialog().getByText("Loading…")).toBeInTheDocument();
    boards.release(0);
    expect(await dialog().findByRole("checkbox", { name: "#1 Beacon 1" })).toBeInTheDocument();
    api.unmount();

    await openLinking(linked, { [`GET ${PLAN}/investigations`]: failOnce(BOARDS) });
    expect(await dialog().findByText("Could not load the investigations")).toBeInTheDocument();
    await userEvent.click(dialog().getByRole("button", { name: "Try again" }));
    expect(await dialog().findByRole("checkbox", { name: "#1 Beacon 1" })).toBeChecked();
  });

  it("says when the team has none", async () => {
    await openLinking(ask(), { [`GET ${PLAN}/investigations`]: [] });

    expect(await dialog().findByText("The team has no investigations yet.")).toBeInTheDocument();
    expect(save()).toBeDisabled();
  });

  it("finds one among a hundred by its words, the linked ones first", async () => {
    const many = Array.from({ length: 100 }, (_, i) => inv(100 - i, { id: `inv_${100 - i}` }));
    await openLinking(linked, { [`GET ${PLAN}/investigations`]: many });

    const box = await dialog().findByRole("searchbox", { name: "Find an investigation" });
    expect(within(dialog().getByRole("group", { name: "Chosen" })).getByRole("checkbox")).toBeChecked();
    await userEvent.type(box, "#42 ");
    expect(dialog().getAllByRole("checkbox")).toHaveLength(1);
    expect(dialog().getByRole("checkbox", { name: "#42 Beacon 42" })).toBeInTheDocument();
  });

  it("keeps what was ticked when it is refused, and says why", async () => {
    const refusal = "Investigation #3 was merged into another one, which has its links now";
    await openLinking(linked, { [`PUT ${LINK_ROUTE}`]: reply(409, { detail: refusal }) });
    await dialog().findByRole("checkbox", { name: "#3 Beacon 3" });

    await tick("#3 Beacon 3");
    await userEvent.click(save());

    await waitFor(() => expect(latestToast()).toHaveTextContent(refusal));
    expect(dialog().getByRole("checkbox", { name: "#3 Beacon 3" })).toBeChecked();
    expect(save()).toBeEnabled();
  });

  it("lets go of one that can't be linked any more, which would have every save refused", async () => {
    let boards = BOARDS;
    const api = openLists({
      list: planOf(linked),
      me: hunter,
      routes: { [`GET ${PLAN}/investigations`]: () => boards, [`PUT ${LINK_ROUTE}`]: linked },
    });
    await loaded();
    await pick("Any others?", "Link an investigation");
    await dialog().findByRole("checkbox", { name: "#3 Beacon 3" });
    await tick("#3 Beacon 3");
    expect(save()).toBeEnabled();

    boards = BOARDS.filter((b) => b.number !== 3); // merged into another one
    await api.reload();

    await waitFor(() => expect(dialog().queryByRole("checkbox", { name: "#3 Beacon 3" })).not.toBeInTheDocument());
    expect(save()).toBeDisabled();
  });

  it("follows what someone else links while it is open, and keeps what was ticked", async () => {
    let q = linked;
    const api = openLists({
      list: () => planOf(q),
      me: hunter,
      routes: { [`GET ${PLAN}/investigations`]: BOARDS, [`PUT ${LINK_ROUTE}`]: linked },
    });
    await loaded();
    await pick("Any others?", "Link an investigation");
    await dialog().findByRole("checkbox", { name: "#3 Beacon 3" });
    await tick("#3 Beacon 3");

    q = ask({ investigations: [worked({ id: "inv_2", number: 2 })] });
    await api.reload();

    await waitFor(() => expect(dialog().getByRole("checkbox", { name: "#2 Beacon 2" })).toBeChecked());
    expect(dialog().getByRole("checkbox", { name: "#1 Beacon 1" })).not.toBeChecked();
    expect(dialog().getByRole("checkbox", { name: "#3 Beacon 3" })).toBeChecked();
    await userEvent.click(save());
    await gone();
    expect(api.called(`PUT ${AT}/questions/pqn_q/investigations`).map((c) => c.body)).toEqual([
      { add: ["inv_3"], remove: [] },
    ]);
  });

  it("is offered to the Intel cell, and not to Management", async () => {
    const api = openLists({ list: deciderPlanList({ hypotheses: [h], questions: [ask()] }), me: decider });
    await loaded();
    expect(await openMenu("Any others?")).not.toContain("Link an investigation");
    api.unmount();

    openLists({ list: deciderPlanList({ hypotheses: [h], questions: [ask()], links: true }), me: decider });
    await loaded();
    const offered = await openMenu("Any others?");
    expect(offered[0]).toBe("Link an investigation");
    expect(offered).not.toContain("Start an investigation"); // only the team starts one
  });
});

describe("The investigations that serve no question", () => {
  const heading = () => screen.queryByRole("heading", { name: "Investigations not linked to a question" });
  const listed = () => within(screen.getByRole("list", { name: "Investigations not linked to a question" }));

  it("shows no list when there are none", async () => {
    openLists({ list: planOf(ask()) });
    await loaded();

    expect(heading()).not.toBeInTheDocument();
  });

  it("names each with where it stands, and links it to the questions chosen", async () => {
    const other = ask({ id: "pqn_other", text: "And then?", ...answered() });
    const api = openLists({
      list: planList({ hypotheses: [h], questions: [ask(), other], unlinked: [inv(5), inv(6, { status: "draft" })] }),
      routes: { "PUT /investigations/:id/plan": { questions: [], links: true } },
    });
    await loaded();

    expect(listed().getByRole("link", { name: "#5 Beacon 5" })).toHaveAttribute("href", "/i/inv_5");
    expect(listed().getByRole("link", { name: "#6 Beacon 6" }).closest("li")).toHaveTextContent("Draft");
    await userEvent.click(listed().getAllByRole("button", { name: "Link to a question" })[0]!);
    expect(dialog().getByText("#5 Beacon 5")).toBeInTheDocument();
    expect(within(dialog().getByRole("group", { name: "Answered" })).getByRole("checkbox")).toHaveAccessibleName(
      "And then?",
    );
    await tick("Any others?");
    await userEvent.click(save());

    await gone();
    expect(api.called("PUT /investigations/inv_5/plan").map((c) => c.body)).toEqual([{ add: ["pqn_q"], remove: [] }]);
  });

  it("gives the focus to its heading once the investigation it was on is linked", async () => {
    let unlinked = [inv(5), inv(6)];
    openLists({
      list: () => planOf(ask(), { unlinked }),
      me: hunter,
      routes: {
        "PUT /investigations/:id/plan": () => {
          unlinked = [inv(6)];
          return { questions: [], links: true };
        },
      },
    });
    await loaded();
    await userEvent.click(listed().getAllByRole("button", { name: "Link to a question" })[0]!);
    await tick("Any others?");
    await userEvent.click(save());

    await waitFor(() => expect(listed().queryByRole("link", { name: "#5 Beacon 5" })).not.toBeInTheDocument());
    await waitFor(() => expect(heading()).toHaveFocus());
  });

  it("shows five, and the rest on request", async () => {
    const many = Array.from({ length: 100 }, (_, i) => inv(i + 1));
    openLists({ list: planOf(ask(), { unlinked: many }) });
    await loaded();

    expect(listed().getAllByRole("listitem")).toHaveLength(5);
    expect(within(heading()!.parentElement!).getByText("100")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show all 100" }));
    expect(listed().getAllByRole("listitem")).toHaveLength(100);
  });

  it.each([
    { who: "Management", list: planOf(ask(), { unlinked: [inv(5)], links: false }) },
    {
      who: "anyone, while the plan has no question",
      list: planOf(ask({ state: "suggested" }), { unlinked: [inv(5)] }),
    },
  ])("gives $who the list, and no button", async ({ list }) => {
    openLists({ list });
    await loaded();

    expect(listed().getByRole("link", { name: "#5 Beacon 5" })).toBeInTheDocument();
    expect(listed().queryByRole("button")).not.toBeInTheDocument();
  });

  it("leads to each where the area shows it", async () => {
    mockApi({
      [`GET ${PLAN}/list`]: planOf(ask({ investigations: [worked({ id: "inv_1" })] }), { unlinked: [inv(5)] }),
      [`GET ${PLAN}/requirements`]: reply(404),
    });
    renderPage(<PlanLists source={{ ...source, boardPath: (id) => `/b/${id}` }} />, { me: decider });

    expect(await screen.findByRole("link", { name: "#5 Beacon 5" })).toHaveAttribute("href", "/b/inv_5");
    expect(within(workers()!).getByRole("link")).toHaveAttribute("href", "/b/inv_1");
  });
});
