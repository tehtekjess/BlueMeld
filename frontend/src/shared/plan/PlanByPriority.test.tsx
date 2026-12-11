// The questions on a team's plan by priority (SPEC 2.21): the order they are worked in, and changing it.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { PlanLevel, PlanList, PlanQuestion } from "@shared/types";
import { latestToast, reply, type ApiCall } from "../../test/render";
import { held } from "../../test/held";
import {
  answered,
  deciderPlanList,
  emptyPlanList,
  heaviestPlanList,
  hypothesis,
  planList,
  question,
  questionChange,
  reopened,
  underRequirement,
} from "../../test/planList";
import { movedQuestions, type MoveTo } from "./questions";
import {
  asked,
  AT,
  byPriority,
  cell,
  decider,
  group,
  hunter,
  LIST,
  listed,
  loaded,
  openLists,
  pick,
  PLAN,
  questionsListed,
} from "./planTestKit";

const Q = `${PLAN}/questions/:id`;
const h = hypothesis({ text: "The actor keeps a way in", tactic: "persistence" });

/** A question at a priority, named by its words. */
const at = (level: PlanLevel, text: string, o: Partial<PlanQuestion> = {}): PlanQuestion =>
  question({ hypothesis_id: h.id, level, text, ...o });
const h1 = at("high", "High one?");
const h2 = at("high", "High two?");
const m1 = at("medium", "Medium one?");
const l1 = at("low", "Low one?");
const questions = [h1, h2, m1, l1];

const orders = (o: Partial<PlanList> = {}) => deciderPlanList({ hypotheses: [h], questions, ...o });

/** A server that moves questions as it is told, and answers the list in that order. (It moves them by the page's own
 * rule, so it can't show that the page takes the server's order: the tests of that script what it answers.) */
function ordering(start: PlanList): { list: () => PlanList; routes: Record<string, unknown> } {
  let list = start;
  return {
    list: () => list,
    routes: {
      [`POST ${Q}/move`]: (call: ApiCall, { id }: Record<string, string>) => {
        const { direction } = call.body as { direction: MoveTo };
        list = { ...list, questions: movedQuestions(list.questions, id!, direction) };
        return list.questions.find((q) => q.id === id);
      },
    },
  };
}

/** The list by priority, of a plan the server keeps in order. */
async function openOrdered(start: PlanList = orders()) {
  const { list, routes } = ordering(start);
  const api = openLists({ list, me: start.decides ? decider : hunter, routes });
  await loaded();
  await byPriority();
  return api;
}

/** Show the answered questions at a priority, which are folded behind a line that counts them. */
async function openAnswered(level: string): Promise<void> {
  await userEvent.click(within(group(level)).getByRole("button", { name: /answered questions?$/ }));
}

/** The words of the questions under each priority. */
const shown = () => Object.fromEntries(["High", "Medium", "Low"].map((l) => [l, questionsListed(group(l))]));
const button = (text: string, name: "Move up" | "Move down") => within(asked(text)).getByRole("button", { name });
const moves = (api: { calls: ApiCall[] }) =>
  api.calls.filter((c) => c.path.endsWith("/move")).map((c) => [c.path, c.body]);

describe("A plan's questions by priority", () => {
  it("are listed under High, Medium and Low in the order they are worked, each with what it sits under", async () => {
    const list = planList();
    openLists({ list });
    await loaded();
    await byPriority();

    const named = (level: PlanLevel, isAnswered: boolean) =>
      list.questions.filter((q) => q.level === level && (q.status === "answered") === isAnswered).map((q) => q.text);
    expect(shown()).toEqual({
      High: named("high", false),
      Medium: named("medium", false),
      Low: named("low", false),
    });
    expect(listed()).toEqual([]); // no hypotheses here
    for (const level of ["High", "Medium"]) await openAnswered(level);
    expect(shown()).toEqual({
      High: [...named("high", false), ...named("high", true)],
      Medium: [...named("medium", false), ...named("medium", true)],
      Low: named("low", false),
    });
    const parents = new Map(list.hypotheses.map((x) => [x.id, x.text]));
    for (const q of list.questions)
      expect(asked(q.text)).toHaveTextContent(q.requirement?.text ?? parents.get(q.hypothesis_id!)!);
    expect(asked(named("high", true)[0]!)).toHaveTextContent(/^Initial access › The actor got in/);
    expect(screen.getByText("4 of 13 questions answered · 5 in progress")).toBeInTheDocument();
  });

  it("keep what is left to answer in view: the answered ones are behind a line at the end that counts them", async () => {
    const done = [at("high", "Done?", answered()), at("high", "Done too?", answered())];
    const again = at("high", "Again?", reopened());
    openLists({ list: orders({ questions: [done[0]!, h1, done[1]!, again, m1] }) });
    await loaded();
    await byPriority();

    expect(shown().High).toEqual(["High one?", "Again?"]); // a reopened one is left to answer
    const line = within(group("High")).getByRole("button", { name: "2 answered questions" });
    expect(line).toHaveAttribute("aria-expanded", "false");
    expect(within(group("High")).getByText("2 of 4 questions answered")).toBeInTheDocument();
    expect(within(group("Medium")).queryByRole("button", { name: /answered/ })).not.toBeInTheDocument();

    line.focus();
    await userEvent.keyboard("{Enter}");
    expect(line).toHaveAttribute("aria-expanded", "true");
    expect(shown().High).toEqual(["High one?", "Again?", "Done?", "Done too?"]);
    // they have no place in what is left, so nothing moves them; their priority can still be set
    expect(within(asked("Done?")).queryByRole("button", { name: /^Move/ })).not.toBeInTheDocument();
    await userEvent.keyboard("{Enter}");
    expect(shown().High).toEqual(["High one?", "Again?"]);
  });

  it("show a priority whose questions are all answered as done, and one with none as empty", async () => {
    openLists({ list: orders({ questions: [{ ...h1, ...answered() }] }) });
    await loaded();
    await byPriority();

    expect(within(group("High")).getByRole("button", { name: "1 answered question" })).toBeInTheDocument();
    expect(within(group("High")).queryByText("Nothing at this priority.")).not.toBeInTheDocument();
    expect(within(group("Low")).getByText("Nothing at this priority.")).toBeInTheDocument();
  });

  it("puts one only suggested after those at its priority, and doesn't count it", async () => {
    openLists({ list: orders({ questions: [...questions, at("high", "New?", { state: "suggested" })] }) });
    await loaded();
    await byPriority();

    expect(questionsListed(group("High"))).toEqual(["High one?", "High two?", "New?"]);
    expect(within(group("High")).getByText("0 of 2 questions answered")).toBeInTheDocument();
    expect(within(group("High")).getByText("1 suggested")).toBeInTheDocument();
    expect(within(asked("New?")).getByRole("button", { name: "Approve" })).toBeInTheDocument();
    expect(within(asked("New?")).queryByRole("button", { name: /^Move/ })).not.toBeInTheDocument();
  });

  it("says what is asked under a requirement, and that it has closed", async () => {
    openLists({
      list: orders({ questions: [at("low", "Closed?", { hypothesis_id: null, ...underRequirement(1, false) })] }),
    });
    await loaded();
    await byPriority();

    expect(asked("Closed?")).toHaveTextContent(/^Requirement closed /);
    expect(within(group("High")).getByText("Nothing at this priority.")).toBeInTheDocument();
  });

  it("folds a priority to its heading, which still says how many are answered, and opens it again", async () => {
    openLists({ list: orders({ questions: [{ ...h1, ...answered() }, h2, m1, l1] }) });
    await loaded();
    await byPriority();
    const fold = within(group("High")).getByRole("button", { name: "High" });
    expect(fold).toHaveAttribute("aria-expanded", "true");

    await userEvent.click(fold);

    expect(shown()).toEqual({ High: [], Medium: ["Medium one?"], Low: ["Low one?"] });
    expect(within(group("High")).getByText("1 of 2 questions answered")).toBeInTheDocument();
    expect(within(group("High")).queryByRole("button", { name: "1 answered question" })).not.toBeInTheDocument();
    await userEvent.click(fold);
    expect(shown().High).toEqual(["High two?"]);
    await openAnswered("High");
    expect(shown().High).toEqual(["High two?", "High one?"]);
  });

  it("goes back to the plan by tactic", async () => {
    openLists({ list: orders() });
    await loaded();
    await byPriority();
    expect(screen.getByRole("tab", { name: "By priority" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("button", { name: /every tactic/ })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("tab", { name: "By tactic" }));

    expect(listed()).toEqual([h.text]);
  });

  it("are all there on the heaviest plan", async () => {
    openLists({ list: heaviestPlanList({ decides: true, orders: true }) });
    await loaded();
    await byPriority();

    expect(questionsListed()).toHaveLength(205);
    expect(screen.getAllByText(/of 100 questions answered$/)).toHaveLength(3);
    expect(screen.getAllByTitle("Move up")).toHaveLength(200);
    const folded = Array.from(document.querySelectorAll(".plan-answered-fold"), (fold) => fold.textContent);
    expect(folded).toEqual(["33 answered questions", "34 answered questions", "33 answered questions"]);
  });

  it("can't be arranged on a plan with none, and says so once the last one is gone", async () => {
    let list = orders({ questions: [h1] });
    const { reload } = openLists({ list: () => list, me: decider });
    await loaded();
    await byPriority();

    list = orders({ questions: [] });
    await reload();

    expect(await screen.findByText("No questions yet")).toBeInTheDocument();
    expect(screen.getByText(/something the team has to find out, to test one of its hypotheses/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Add a question" }));
    expect(screen.getByRole("dialog", { name: "Add a question" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("tab", { name: "By tactic" }));
    expect(screen.queryByRole("tab")).not.toBeInTheDocument(); // there is nothing to arrange
  });

  it("isn't offered on an empty plan", async () => {
    openLists({ list: emptyPlanList() });
    await loaded();

    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
  });
});

describe("A plan by priority, narrowed", () => {
  it("shows the questions of the tactic that is chosen, and says when it has none", async () => {
    const other = hypothesis({ tactic: "impact" });
    openLists({
      list: orders({ hypotheses: [h, other], questions: [h1, question({ hypothesis_id: other.id, text: "Other?" })] }),
    });
    await loaded();
    await byPriority();

    await userEvent.click(cell("Impact"));
    expect(questionsListed()).toEqual(["Other?"]);
    expect(screen.getByText("1 of 2 questions shown")).toBeInTheDocument();

    await userEvent.click(cell("Discovery"));
    expect(screen.getByText("No questions under Discovery")).toBeInTheDocument();
    expect(screen.queryByText(/no owner yet/)).not.toBeInTheDocument(); // it wasn't their own they asked for
    await userEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(questionsListed()).toEqual(["High one?", "Other?"]);
  });

  it("doesn't move a question one place, which may be past one that doesn't show, and says why", async () => {
    const api = openLists({ list: orders(), at: "?view=priority&open=1&tactic=persistence" });
    await loaded();

    const down = button("High one?", "Move down");
    expect(down).toHaveAttribute("aria-disabled", "true");
    expect(down).toHaveAttribute("title", "Clear the filters to move a question one place");
    expect(down).toHaveAccessibleDescription("High one? Clear the filters to move a question one place");
    await userEvent.click(down);
    expect(latestToast()).toHaveTextContent("Clear the filters to move a question one place");
    expect(moves(api)).toEqual([]);

    await userEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(button("High one?", "Move down")).not.toHaveAttribute("aria-disabled", "true");
  });

  it("still moves a question one place among those still open, as it passes over the answered ones anyway", async () => {
    const api = openLists({
      list: orders(),
      at: "?view=priority&open=1",
      routes: { [`POST ${Q}/move`]: h1 },
    });
    await loaded();

    await userEvent.click(button("High one?", "Move down"));
    await waitFor(() => expect(moves(api)).toEqual([[`${AT}/questions/${h1.id}/move`, { direction: "down" }]]));
  });

  it("still takes a question to the end of its priority, or to another", async () => {
    const api = openLists({
      list: orders(),
      at: "?view=priority&tactic=persistence",
      routes: { [`POST ${Q}/move`]: h1, [`PUT ${Q}/level`]: h1 },
    });
    await loaded();

    await pick("High one?", "Move to the bottom");
    await waitFor(() => expect(moves(api)).toEqual([[`${AT}/questions/${h1.id}/move`, { direction: "bottom" }]]));
    await pick("High one?", "Priority: Low");
    await waitFor(() => expect(api.called(`PUT ${AT}/questions/${h1.id}/level`)).toHaveLength(1));
  });

  it("shows only the priorities that have a question of it", async () => {
    openLists({ list: orders({ questions: [h1, { ...m1, ...answered() }] }), at: "?view=priority&open=1" });
    await loaded();

    expect(screen.getByRole("region", { name: "High" })).toBeInTheDocument();
    for (const name of ["Medium", "Low"]) expect(screen.queryByRole("region", { name })).not.toBeInTheDocument();
  });

  it("shows what waits by tactic, as hypotheses wait too", async () => {
    const idea = hypothesis({ text: "An idea", state: "suggested" });
    openLists({
      list: orders({
        hypotheses: [h, idea],
        questions: [h1, at("low", "Changing?", { change: questionChange({ text: "x" }) })],
      }),
    });
    await loaded();
    await byPriority();

    await userEvent.click(screen.getByRole("button", { name: "2 waiting for approval: show only these" }));

    expect(screen.getByRole("tab", { name: "By tactic" })).toHaveAttribute("aria-selected", "true");
    expect(listed()).toEqual([h.text, "An idea"]);
    // and by priority, the questions of that
    await byPriority();
    expect(questionsListed()).toEqual(["Changing?"]);
  });

  it("says when no question waits, only a hypothesis", async () => {
    const idea = hypothesis({ text: "An idea", state: "suggested" });
    openLists({ list: orders({ hypotheses: [h, idea], questions: [h1] }) });
    await loaded();
    await userEvent.click(screen.getByRole("button", { name: /waiting for approval/ }));

    await byPriority();

    expect(screen.getByText("No question is waiting for approval")).toBeInTheDocument();
  });
});

describe("Moving a question", () => {
  it("is for those who order: someone who decides, or the team's lead", async () => {
    for (const list of [orders(), planList({ hypotheses: [h], questions, orders: true })]) {
      const { unmount } = openLists({ list });
      await loaded();
      await byPriority();
      expect(screen.getAllByRole("button", { name: "Move up" })).toHaveLength(4);
      expect(screen.getAllByRole("button", { name: "Move down" })).toHaveLength(4);
      unmount();
    }
    openLists({ list: planList({ hypotheses: [h], questions, orders: false }) });
    await loaded();
    await byPriority();
    expect(screen.queryByRole("button", { name: /^Move/ })).not.toBeInTheDocument();
  });

  it("moves it past the one beside it, the list showing it at once and the focus staying on the button", async () => {
    const slow = held(h1);
    const api = openLists({ list: orders(), routes: { [`POST ${Q}/move`]: slow.handler } });
    await loaded();
    await byPriority();

    const down = button("High one?", "Move down");
    expect(down).toHaveAccessibleDescription("High one?"); // which one it moves
    await userEvent.click(down);

    expect(questionsListed(group("High"))).toEqual(["High two?", "High one?"]); // before the server answers
    expect(button("High one?", "Move down")).toHaveFocus();
    expect(moves(api)).toEqual([[`${AT}/questions/${h1.id}/move`, { direction: "down" }]]);
    slow.release(0);
  });

  it("takes it into the next priority at the edge of its own, the focus following it there", async () => {
    const api = await openOrdered();

    await userEvent.click(button("Medium one?", "Move up"));

    expect(shown()).toEqual({ High: ["High one?", "High two?", "Medium one?"], Medium: [], Low: ["Low one?"] });
    await waitFor(() => expect(button("Medium one?", "Move up")).toHaveFocus());
    await waitFor(() => expect(api.called(`GET ${AT}/list`)).toHaveLength(2)); // and as the server has it now
    expect(questionsListed(group("High"))).toContain("Medium one?");
    expect(button("Medium one?", "Move up")).toHaveFocus();
  });

  it("goes on by keyboard from the bottom of the list to the top, and stops there", async () => {
    const api = await openOrdered();
    button("Low one?", "Move up").focus();

    for (let i = 0; i < 6; i++) await userEvent.keyboard("{Enter}");

    await waitFor(() => expect(questionsListed(group("High"))[0]).toBe("Low one?"));
    expect(questionsListed()).toEqual(["Low one?", "High one?", "High two?", "Medium one?"]);
    const up = button("Low one?", "Move up");
    expect(up).toHaveFocus(); // still there to be read, and to move it back down from
    expect(up).toHaveAttribute("aria-disabled", "true");
    // into Medium, past its one, into High, past its two: five; the sixth press did nothing
    expect(moves(api)).toHaveLength(5);
  });

  it.each([
    { where: "top", text: "High one?", name: "Move up", other: "Move down" },
    { where: "bottom", text: "Low one?", name: "Move down", other: "Move up" },
  ] as const)("says it can't go further at the very $where, and does nothing", async ({ text, name, other }) => {
    const api = await openOrdered();

    expect(button(text, name)).toHaveAttribute("aria-disabled", "true");
    expect(button(text, name)).toBeEnabled(); // the focus can go to it
    expect(button(text, other)).not.toHaveAttribute("aria-disabled", "true");
    await userEvent.click(button(text, name));

    expect(moves(api)).toEqual([]);
    expect(questionsListed()).toEqual(questions.map((q) => q.text));
  });

  it("takes it to the top of its priority from its menu, the list showing it at once", async () => {
    const h3 = at("high", "High three?");
    const slow = held(h3);
    const list = orders({ questions: [h1, h2, h3, m1] });
    const api = openLists({ list, routes: { [`POST ${Q}/move`]: slow.handler } });
    await loaded();
    await byPriority();

    await pick("High three?", "Move to the top");

    expect(shown().High).toEqual(["High three?", "High one?", "High two?"]); // before the server answers
    expect(moves(api)).toEqual([[`${AT}/questions/${h3.id}/move`, { direction: "top" }]]);
    expect(within(asked("High three?")).getByRole("button", { name: "More actions" })).toHaveFocus();
    slow.release(0);
    await waitFor(() => expect(latestToast()).toHaveTextContent("Moved to the top of High"));
  });

  it("takes it to the bottom, and says why it couldn't", async () => {
    const refused = reply(409, { detail: "The question is already at the bottom of its priority" });
    openLists({ list: orders(), routes: { [`POST ${Q}/move`]: refused } });
    await loaded();
    await byPriority();

    await pick("High one?", "Move to the bottom");

    await waitFor(() => expect(latestToast()).toHaveTextContent("already at the bottom of its priority"));
    await waitFor(() => expect(shown().High).toEqual(["High one?", "High two?"])); // as the server has it
  });

  it("goes past what is left to answer, over the answered ones that are folded away", async () => {
    const done = at("high", "Done?", answered());
    const api = await openOrdered(orders({ questions: [h1, done, h2, m1] }));

    await userEvent.click(button("High two?", "Move up"));

    expect(shown().High).toEqual(["High two?", "High one?"]);
    expect(moves(api)).toHaveLength(1);
    expect(button("High two?", "Move up")).toHaveAttribute("aria-disabled", "true"); // the first that is left
  });

  it("puts a refused move back as the server has it, and says why", async () => {
    openLists({
      list: orders(),
      routes: { [`POST ${Q}/move`]: reply(409, { detail: "The question is already at the top of the list" }) },
    });
    await loaded();
    await byPriority();

    await userEvent.click(button("Medium one?", "Move up"));

    await waitFor(() => expect(latestToast()).toHaveTextContent("The question is already at the top of the list"));
    await waitFor(() => expect(questionsListed(group("Medium"))).toEqual(["Medium one?"]));
    await waitFor(() => expect(button("Medium one?", "Move up")).toHaveFocus());
  });

  it("takes the order the server has once the move is made, whatever it showed meanwhile", async () => {
    let list = orders();
    const move = () => {
      list = orders({ questions: [h2, { ...l1, level: "high" }, h1, m1] }); // someone else moved Low one? too
      return h1;
    };
    openLists({ list: () => list, me: decider, routes: { [`POST ${Q}/move`]: move } });
    await loaded();
    await byPriority();

    await userEvent.click(button("High one?", "Move down"));

    await waitFor(() => expect(questionsListed(group("High"))).toEqual(["High two?", "Low one?", "High one?"]));
  });

  it("isn't put back by a list that was loading as it moved, and loads the list once after quick moves", async () => {
    const start = orders({ questions: [h1, h2, { ...m1, level: "high" }] });
    let slow: ReturnType<typeof held> | null = null;
    const list = (call: ApiCall) => (slow ? slow.handler(call) : start);
    const posts = held(h1);
    const api = openLists({ list, me: decider, routes: { [`POST ${Q}/move`]: posts.handler } });
    await loaded();
    await byPriority();
    const order = () => questionsListed(group("High"));
    const reads = () => api.called(`GET ${AT}/list`).length;

    slow = held(start); // a live update: the list is loading, as it was
    api.startReload();
    await waitFor(() => expect(slow.waiting()).toBe(1));
    const before = reads();
    await userEvent.click(button("High one?", "Move down"));
    await userEvent.click(button("High one?", "Move down"));
    expect(order()).toEqual(["High two?", "Medium one?", "High one?"]);
    slow.release(0);

    // the second move waits for the first, so the server makes them in order
    await waitFor(() => expect(posts.calls).toHaveLength(1));
    expect(order()).toEqual(["High two?", "Medium one?", "High one?"]);
    posts.release(0);
    await waitFor(() => expect(posts.calls).toHaveLength(2));
    expect(reads()).toBe(before); // not while a move is still to be made
    posts.release(1);
    await waitFor(() => expect(reads()).toBe(before + 1));
    expect(order()).toEqual(["High two?", "Medium one?", "High one?"]);
  });

  it("puts the order back as it was when the server can't be reached at all", async () => {
    let down = false;
    const list = () => (down ? reply(500, { detail: "The server stopped." }) : orders());
    const move = () => reply(500, { detail: "The server stopped." });
    openLists({ list, me: decider, routes: { [`POST ${Q}/move`]: move } });
    await loaded();
    await byPriority();
    down = true;

    await userEvent.click(button("High one?", "Move down"));

    await waitFor(() => expect(latestToast()).toHaveTextContent("The server stopped."));
    await waitFor(() => expect(questionsListed(group("High"))).toEqual(["High one?", "High two?"]));
  });

  it("leaves the focus where the person put it meanwhile", async () => {
    const slow = held(m1);
    openLists({ list: orders(), routes: { [`POST ${Q}/move`]: slow.handler } });
    await loaded();
    await byPriority();

    await userEvent.click(button("Medium one?", "Move up"));
    screen.getByRole("tab", { name: "By tactic" }).focus();
    slow.release(0);

    await waitFor(() => expect(slow.waiting()).toBe(0));
    expect(screen.getByRole("tab", { name: "By tactic" })).toHaveFocus();
  });

  it("keeps the focus on its menu when its priority is set there and it goes elsewhere", async () => {
    let list = orders();
    const set = (call: ApiCall) => {
      const { level } = call.body as { level: PlanLevel };
      list = orders({ questions: [h1, h2, l1, { ...m1, level }] });
      return m1;
    };
    openLists({ list: () => list, me: decider, routes: { [`PUT ${Q}/level`]: set } });
    await loaded();
    await byPriority();

    await pick("Medium one?", "Priority: Low");

    await waitFor(() => expect(questionsListed(group("Low"))).toEqual(["Low one?", "Medium one?"]));
    await waitFor(() =>
      expect(within(asked("Medium one?")).getByRole("button", { name: "More actions" })).toHaveFocus(),
    );
  });

  it("doesn't take back a focus the person let go of, when a row they used is drawn again elsewhere", async () => {
    let list = orders();
    const { reload } = openLists({ list: () => list, me: decider });
    await loaded();
    await byPriority();
    const used = button("Medium one?", "Move up");
    used.focus();
    used.blur(); // a press on an empty part of the page

    list = orders({ questions: [h1, h2, l1, { ...m1, level: "low" }] });
    await reload();

    await waitFor(() => expect(questionsListed(group("Low"))).toEqual(["Low one?", "Medium one?"]));
    expect(document.body).toHaveFocus();
  });

  it("follows the order as someone else changes it", async () => {
    let list = orders({ questions: [h1, h2] });
    const { reload } = openLists({ list: () => list, me: decider });
    await loaded();
    await byPriority();

    list = orders({ questions: [h2, { ...h1, ...answered() }] });
    await reload();

    await waitFor(() => expect(questionsListed(group("High"))).toEqual(["High two?"]));
    await openAnswered("High");
    expect(within(asked("High one?")).getByText("Answered")).toBeInTheDocument();
    // at its priority, and on the whole plan
    expect(within(screen.getByRole("region", { name: LIST })).getAllByText("1 of 2 questions answered")).toHaveLength(
      2,
    );
  });
});
