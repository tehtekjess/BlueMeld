// The questions on a team's plan, by tactic (SPEC 2.21): each row, what waits on one, and its menu.
import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { PlanList, PlanQuestion } from "@shared/types";
import { failOnce, latestToast, nth, reply } from "../../test/render";
import { held } from "../../test/held";
import {
  ALICE,
  answered,
  change,
  deciderPlanList,
  heaviestPlanList,
  hypothesis,
  LEE,
  planList,
  planTactics,
  question,
  questionChange,
  questionWith,
  reopened,
  requirementIds,
  underRequirement,
  UNBROKEN,
} from "../../test/planList";
import {
  addButton,
  asked,
  AT,
  cell,
  decider,
  group,
  LIST,
  listed,
  loaded,
  openLists,
  openMenu,
  pick,
  PLAN,
  questionsListed,
  row,
} from "./planTestKit";

const Q = `${PLAN}/questions/:id`;
const h = hypothesis({ text: "The actor keeps a way in", tactic: "persistence" });
const under = { hypothesis_id: h.id };

/** A plan with one hypothesis, and these questions. */
const withQuestions = (questions: PlanQuestion[], o: Partial<PlanList> = {}) =>
  planList({ hypotheses: [h], questions, ...o });
/** The same plan, as someone who decides reads it. */
const decided = (questions: PlanQuestion[], o: Partial<PlanList> = {}) =>
  deciderPlanList({ hypotheses: [h], questions, ...o });

describe("A question on a team's plan", () => {
  it("shows its words, priority, status, owner and when it last changed", async () => {
    openLists({
      list: withQuestions([
        question({ ...under, text: "Whose?", level: "high", owner: ALICE }),
        question({ ...under, text: "Mine?", level: "high", owner: LEE }),
        question({ ...under, text: "Nobody's?", level: "low", ...answered("Yes, WKS-FIN-07.") }),
      ]),
    });
    await loaded();

    // each column says what it is, for someone who can't see the heading over it
    expect(asked("Whose?")).toHaveTextContent(/^Whose\?Priority: HighStatus: OpenOwner: Alice HunterUpdated: 3h ago$/);
    expect(asked("Mine?")).toHaveTextContent("Owner: You"); // Lee's, who reads it
    expect(asked("Nobody's?")).toHaveTextContent(
      /^Nobody's\?Priority: LowStatus: AnsweredOwner: NobodyUpdated: 3h agoAnswer: Yes, WKS-FIN-07\. Mara Okafor, 2h ago$/,
    );
  });

  it("shows why a question was reopened, and its earlier answer", async () => {
    openLists({ list: withQuestions([question({ ...under, text: "Any others?", ...reopened("Only FS-01.") })]) });
    await loaded();

    const here = asked("Any others?");
    expect(within(here).getByText("Reopened")).toBeInTheDocument();
    expect(here).toHaveTextContent("Not actually answered: Only FS-01. Alice Hunter, 1h ago");
    expect(here).toHaveTextContent("Earlier answer: No. Mara Okafor, 2h ago");
  });

  it("is listed with its hypothesis, in the order the questions are worked", async () => {
    const list = planList();
    openLists({ list });
    await loaded();

    for (const each of list.hypotheses.filter((x) => x.state === "current")) {
      const here = list.questions.filter((q) => q.hypothesis_id === each.id).map((q) => q.text);
      expect(here.length).toBeGreaterThan(0);
      expect(
        questionsListed(within(row(each.text)).getByRole("list", { name: `Questions about: ${each.text}` })),
      ).toEqual(here);
    }
    expect(questionsListed()).toHaveLength(list.questions.length);
  });

  it("is counted on its tactic's heading and cell, with how many are answered", async () => {
    const suggested = question({ ...under, state: "suggested" });
    openLists({ list: withQuestions([question({ ...under, ...answered() }), question(under), suggested]) });
    await loaded();

    expect(cell("Persistence")).toHaveAccessibleName(
      "Persistence: 1 hypothesis, 1 of 2 questions answered, 1 suggested",
    );
    expect(cell("Impact")).toHaveAccessibleName("Impact: No hypothesis yet");
    expect(within(group("Persistence")).getByText("1 of 2 questions answered")).toBeInTheDocument();
    expect(within(group("Persistence")).getByText("1 suggested")).toBeInTheDocument();
    await userEvent.click(within(group("Persistence")).getByRole("button", { name: "Persistence" }));
    expect(within(group("Persistence")).getByText("1 hypothesis · 1 of 2 questions answered")).toBeInTheDocument();
  });

  it("is not counted where there is none", async () => {
    openLists({ list: planList({ hypotheses: [h], tactics: planTactics({ persistence: 2 }) }) });
    await loaded();

    expect(cell("Persistence")).toHaveAccessibleName("Persistence: 1 hypothesis, 2 TTP reports");
  });

  it("is in a group of its own, after the tactics, when it is asked straight under a requirement", async () => {
    const list = withQuestions([
      question({ ...under, text: "Under the hypothesis?" }),
      question({ ...underRequirement(4), text: "Under a requirement?" }),
      question({ ...underRequirement(2, false), text: "Under a closed one?", ...answered() }),
    ]);
    openLists({ list });
    await loaded();

    const regions = within(screen.getByRole("region", { name: LIST })).getAllByRole("region");
    expect(regions.map((r) => within(r).getAllByRole("heading")[0]!.textContent)).toEqual([
      "Persistence",
      "Asked under a requirement",
    ]);
    const loose = group("Asked under a requirement");
    expect(questionsListed(loose)).toEqual(["Under a requirement?", "Under a closed one?"]);
    expect(within(loose).getByText("1 of 2 questions answered")).toBeInTheDocument();
    const [fourth, second] = [4, 2].map((n) => underRequirement(n).requirement!.text);
    expect(asked("Under a requirement?")).toHaveTextContent(`Requirement 4 › ${fourth}`);
    expect(asked("Under a closed one?")).toHaveTextContent(`Requirement closed ${second}`);
    // what is cut off is the tooltip's
    expect(within(loose).getByTitle(`Requirement 4: ${fourth}`)).toBeInTheDocument();
  });

  it("can be all there is on a plan, with no hypothesis", async () => {
    openLists({
      list: planList({ hypotheses: [], questions: [question({ ...underRequirement(1), text: "Is it?" })] }),
    });
    await loaded();

    expect(listed()).toEqual([]);
    expect(questionsListed()).toEqual(["Is it?"]);
    expect(screen.queryByText("No hypotheses yet")).not.toBeInTheDocument();
    expect(
      screen.getByText("0 of 1 question answered", { selector: ".plan-list-head .plan-meta" }),
    ).toBeInTheDocument();
  });

  it("can be asked of any hypothesis on the plan, and of none only suggested", async () => {
    const idea = hypothesis({ text: "An idea", tactic: "impact", state: "suggested" });
    openLists({ list: deciderPlanList({ hypotheses: [h, idea] }) });
    await loaded();

    expect(within(row(h.text)).getByText("No questions yet.")).toBeInTheDocument();
    expect(within(row(idea.text)).queryByText("No questions yet.")).not.toBeInTheDocument();
    expect(within(row(idea.text)).queryByRole("button", { name: "Add a question" })).not.toBeInTheDocument();
    const add = within(row(h.text)).getByRole("button", { name: "Add a question" });
    expect(add).toHaveAccessibleDescription(h.text); // which hypothesis
    await userEvent.click(add);
    expect(screen.getByRole("dialog", { name: "Add a question" })).toBeInTheDocument();
  });

  it("says who it is when the plan can't name its owner", async () => {
    openLists({ list: withQuestions([question({ ...under, text: "Whose?", owner: { id: "usr_gone", name: null } })]) });
    await loaded();

    expect(asked("Whose?")).toHaveTextContent("Owner: Someone");
  });

  it("cuts a long answer, and shows it whole on request, saying whose question it is", async () => {
    const tall = vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(400); // past three lines
    try {
      const long = "One server after another. ".repeat(40).trim();
      const text = `Is ${UNBROKEN} clean?`;
      openLists({ list: withQuestions([question({ ...under, text, ...answered(`${long}\n${UNBROKEN}`) })]) });
      await loaded();
      const here = within(asked(text));
      const answer = () => here.getByText(/One server after another/);
      expect(answer()).toHaveClass("clamped");

      const more = here.getByRole("button", { name: "Show more" });
      expect(more).toHaveAccessibleDescription(text);
      await userEvent.click(more);

      expect(answer()).not.toHaveClass("clamped");
      expect(answer()).toHaveTextContent(`${long} ${UNBROKEN}`);
      await userEvent.click(here.getByRole("button", { name: "Show less" }));
      expect(answer()).toHaveClass("clamped");
    } finally {
      tall.mockRestore();
    }
  });
});

describe("A plan with many questions", () => {
  it("opens folded, and opens in full: three hundred questions under a hundred hypotheses and the requirements", async () => {
    const list = heaviestPlanList({ decides: true });
    openLists({ list });
    await loaded();
    expect(questionsListed()).toEqual([]);
    const loose = group("Asked under a requirement");
    const openAll = screen.getByRole("button", { name: "Open every tactic" });

    await userEvent.click(openAll);

    expect(questionsListed()).toHaveLength(305);
    expect(new Set(questionsListed())).toHaveLength(new Set(list.questions.map((q) => q.text)).size);
    expect(questionsListed(loose)).toHaveLength(12);
    expect(within(loose).getAllByText("Requirement closed")).toHaveLength(6);
    expect(openAll).toHaveTextContent("Fold every tactic"); // the same button folds them again
    await userEvent.click(openAll);
    expect(questionsListed()).toEqual([]);
  });

  it.each([
    { questions: 40, opens: "open" },
    { questions: 41, opens: "folded" },
  ])("opens $opens with $questions questions, however few hypotheses it has", async ({ questions, opens }) => {
    const many = Array.from({ length: questions - 1 }, () => question(under));
    openLists({ list: withQuestions([...many, question(underRequirement(1))]) });
    await loaded();

    expect(questionsListed()).toHaveLength(opens === "open" ? questions : 0);
    // the group under the requirements folds on its own too
    const fold = within(group("Asked under a requirement")).getByRole("button", { name: "Asked under a requirement" });
    await userEvent.click(fold);
    expect(questionsListed()).toHaveLength(opens === "open" ? questions - 1 : 1);
  });
});

describe("A question that waits for approval", () => {
  const recorded = (list: PlanList) => questionWith(list, (q) => q.state === "suggested");
  const changing = (list: PlanList) => questionWith(list, (q) => q.change !== null);

  it("shows who suggested it, under its hypothesis, and lets someone who decides approve it", async () => {
    const list = deciderPlanList();
    const q = recorded(list);
    const answer = held(q);
    const api = openLists({ list, routes: { [`POST ${Q}/approve`]: answer.handler } });
    await loaded();

    const parent = list.hypotheses.find((x) => x.id === q.hypothesis_id)!;
    const here = within(within(row(parent.text)).getByText(q.text).closest("li")!);
    expect(here.getByText("Waiting for approval")).toBeInTheDocument();
    expect(here.getByText(/^Suggested by Alice Hunter, .+ ago$/)).toBeInTheDocument(); // Mara needn't be told who decides
    expect(here.queryByText("Open")).not.toBeInTheDocument(); // it isn't on the plan yet
    expect(here.queryByRole("button", { name: "More actions" })).not.toBeInTheDocument();
    const approve = here.getByRole("button", { name: "Approve" });
    expect(approve).toHaveAccessibleDescription(q.text); // which one it approves
    await userEvent.click(approve);
    expect(approve).toBeDisabled();
    expect(here.getByRole("button", { name: "Decline" })).toBeDisabled();
    answer.release(0);

    await waitFor(() => expect(latestToast()).toHaveTextContent("Question approved: it is on the plan"));
    expect(api.called(`POST ${AT}/questions/${q.id}/approve`)).toHaveLength(1);
    expect(api.called(`GET ${AT}/list`)).toHaveLength(2);
  });

  it("can be declined, and says why when it couldn't be", async () => {
    const list = deciderPlanList();
    const q = recorded(list);
    openLists({
      list,
      routes: {
        [`POST ${Q}/decline`]: failOnce(
          { ok: true },
          reply(409, { detail: "That suggestion is not waiting for approval" }),
        ),
      },
    });
    await loaded();

    await userEvent.click(within(asked(q.text)).getByRole("button", { name: "Decline" }));
    await waitFor(() => expect(latestToast()).toHaveTextContent("That suggestion is not waiting for approval"));
    await userEvent.click(within(asked(q.text)).getByRole("button", { name: "Decline" }));
    await waitFor(() => expect(latestToast()).toHaveTextContent("Question declined"));
  });

  it("shows a suggested change against what it would change, and decides it by its own id", async () => {
    const other = hypothesis({ text: "The actor phished its way in", tactic: "initial-access" });
    const q = question({
      ...under,
      text: "Were tasks made on workstations?",
      change: questionChange({ text: "Were tasks made on workstations or servers?", hypothesis_id: other.id }),
    });
    const api = openLists({
      list: deciderPlanList({ hypotheses: [h, other], questions: [q] }),
      routes: { [`POST ${Q}/approve`]: q, [`POST ${Q}/decline`]: { ok: true } },
    });
    await loaded();

    const here = within(asked(q.text));
    expect(here.getByText("Open")).toBeInTheDocument(); // it goes on meanwhile
    const value = (name: string) => here.getByText(name).nextElementSibling!;
    expect(value("Question").querySelector("ins")).toHaveTextContent("workstations or servers?");
    expect(value("Under").querySelector("del")).toHaveTextContent(h.text);
    expect(value("Under").querySelector("ins")).toHaveTextContent(other.text);
    await userEvent.click(here.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(latestToast()).toHaveTextContent("Change approved"));
    await userEvent.click(here.getByRole("button", { name: "Decline" }));
    await waitFor(() => expect(latestToast()).toHaveTextContent("Change declined"));
    expect(api.called(`POST ${AT}/questions/${q.change!.id}/approve`)).toHaveLength(1);
    expect(api.called(`POST ${AT}/questions/${q.change!.id}/decline`)).toHaveLength(1);
  });

  it("says where a change would move it from a requirement to another, and when it would change nothing", async () => {
    const [, second] = requirementIds(1, 2);
    const moving = question({
      ...underRequirement(4),
      text: "Moving?",
      change: questionChange({ requirement_id: second }),
    });
    const same = question({ ...under, text: "Same?", change: questionChange({ text: "Same?" }) });
    openLists({ list: decided([moving, same]) });
    await loaded();

    const value = within(asked("Moving?")).getByText("Under").nextElementSibling!;
    expect(value).toHaveTextContent("Requirement 4 Requirement 2");
    expect(within(asked("Moving?")).getAllByRole("term")).toHaveLength(1); // its words stay as they are
    expect(within(asked("Same?")).getByText("The question says this already.")).toBeInTheDocument();
    expect(within(asked("Same?")).getByRole("button", { name: "Decline" })).toBeInTheDocument();
  });

  it("has no buttons for a hunter but Withdraw on their own, who is told who decides", async () => {
    const list = planList();
    const own = changing(list);
    expect(own.change!.by.id).toBe(LEE.id);
    const others = recorded(list);
    const mine = question({ text: "Mine?", hypothesis_id: own.hypothesis_id, state: "suggested", by: LEE });
    const api = openLists({
      list: { ...list, questions: [...list.questions, mine] },
      routes: { [`POST ${Q}/withdraw`]: { ok: true } },
    });
    await loaded();

    const decides = (text: string) => within(asked(text)).queryByRole("button", { name: /Approve|Decline/ });
    expect([own, others, mine].map((q) => decides(q.text))).toEqual([null, null, null]);
    expect(within(asked(others.text)).queryByRole("button", { name: "Withdraw" })).not.toBeInTheDocument();
    expect(within(asked(others.text)).getByText(/ · Management or the Fusion cell decides$/)).toBeInTheDocument();
    expect(within(asked("Mine?")).getByText(/^Suggested by you, /)).toBeInTheDocument();

    await userEvent.click(within(asked("Mine?")).getByRole("button", { name: "Withdraw" }));
    await waitFor(() => expect(latestToast()).toHaveTextContent("Your question withdrawn"));
    await userEvent.click(within(asked(own.text)).getByRole("button", { name: "Withdraw" }));
    await waitFor(() => expect(latestToast()).toHaveTextContent("Your change withdrawn"));
    expect(api.called(`POST ${AT}/questions/${mine.id}/withdraw`)).toHaveLength(1);
    expect(api.called(`POST ${AT}/questions/${own.change!.id}/withdraw`)).toHaveLength(1);
  });

  it("shows with everything else that waits, under the hypothesis it belongs to", async () => {
    const changed = hypothesis({ text: "Changing", tactic: "impact", change: change({ text: "x" }) });
    const quiet = hypothesis({ text: "Nothing waits", tactic: "impact" });
    const list = deciderPlanList({
      hypotheses: [h, changed, quiet],
      questions: [
        question({ ...under, text: "Quiet?" }),
        question({ ...under, text: "Changing?", change: questionChange({ text: "x" }) }),
        question({ hypothesis_id: changed.id, text: "Quiet too?" }),
        question({ ...underRequirement(1), text: "New, under a requirement?", state: "suggested" }),
      ],
    });
    openLists({ list });
    await loaded();

    await userEvent.click(screen.getByRole("button", { name: "3 waiting for approval: show only these" }));

    expect(listed()).toEqual([h.text, "Changing"]);
    expect(questionsListed()).toEqual(["Changing?", "New, under a requirement?"]);
    // a hypothesis that waits says that its questions don't, rather than that it has none
    expect(within(row("Changing")).getByText("None of its questions is waiting.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add a question" })).not.toBeInTheDocument();
    expect(screen.getByText("3 waiting for approval")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(questionsListed()).toHaveLength(4);
  });

  it("goes back to all of the plan once the last is decided", async () => {
    const waiting = question({ ...under, text: "New?", state: "suggested" });
    let list = decided([question({ ...under, text: "Old?" }), waiting]);
    const { reload } = openLists({ list: () => list, me: decider });
    await loaded();
    await userEvent.click(screen.getByRole("button", { name: /waiting for approval/ }));
    expect(questionsListed()).toEqual(["New?"]);

    list = decided([question({ ...under, text: "Old?" }), { ...waiting, state: "current" }]);
    await reload();

    await waitFor(() => expect(questionsListed()).toEqual(["Old?", "New?"]));
    expect(screen.queryByRole("button", { name: /waiting/ })).not.toBeInTheDocument();

    // what is suggested later waits beside the rest: the list isn't narrowed again unasked
    list = decided([question({ ...under, text: "Old?" }), { ...waiting, id: "pqn_later", text: "Later?" }]);
    await reload();
    await waitFor(() => expect(questionsListed()).toEqual(["Old?", "Later?"]));
    expect(screen.getByRole("button", { name: /^1 waiting for approval/ })).toBeInTheDocument();
  });
});

describe("The focus, once a question's button that had it is gone", () => {
  const waiting = question({ ...under, text: "New?", state: "suggested" });

  /** A plan where deciding the waiting question leaves these. */
  async function decideOn(button: "Approve" | "Decline", after: PlanQuestion[], before: PlanQuestion[] = [waiting]) {
    let list = decided(before);
    const decide = () => {
      list = decided(after);
      return { ok: true };
    };
    openLists({
      list: () => list,
      me: decider,
      routes: { [`POST ${Q}/approve`]: decide, [`POST ${Q}/decline`]: decide },
    });
    await loaded();
    await userEvent.click(within(asked("New?")).getByRole("button", { name: button }));
  }

  it("goes to the question that was approved, which is still there", async () => {
    await decideOn("Approve", [{ ...waiting, state: "current" }]);

    await waitFor(() => expect(within(asked("New?")).getByText("Open")).toBeInTheDocument());
    await waitFor(() => expect(screen.getByText("New?")).toHaveFocus());
  });

  it("goes to its hypothesis when the question is gone", async () => {
    await decideOn("Decline", []);

    await waitFor(() => expect(questionsListed()).toEqual([]));
    await waitFor(() => expect(within(row(h.text)).getByRole("heading", { name: h.text })).toHaveFocus());
  });

  it("goes to the list's heading when it sat under no hypothesis", async () => {
    await decideOn("Decline", [], [question({ ...underRequirement(1), text: "New?", state: "suggested" })]);

    await waitFor(() => expect(questionsListed()).toEqual([]));
    await waitFor(() => expect(screen.getByRole("heading", { name: LIST })).toHaveFocus());
  });
});

describe("A question's menu", () => {
  const open = question({ ...under, text: "Open?" });
  const done = question({ ...under, text: "Done?", ...answered() });
  const again = question({ ...under, text: "Again?", ...reopened() });
  const changing = question({ ...under, text: "Changing?", change: questionChange({ text: "x" }) });
  const mine = question({ ...under, text: "Mine?", state: "suggested", by: LEE });
  const theirs = question({ ...under, text: "Theirs?", state: "suggested", by: ALICE });
  const all = [open, done, again, changing, mine, theirs];
  const orders = ["Change the owner", "Priority: High", "Priority: Medium", "Priority: Low"];

  it.each([
    {
      who: "someone who decides",
      list: decided(all),
      offers: {
        // each is medium: the first, one that is answered, one between them, and the last
        "Open?": ["Edit the question", "Write the answer", ...orders, "Move to the bottom", "Remove…"],
        "Done?": ["Edit the question", "Answer again", "Not actually answered…", ...orders, "Remove…"],
        "Again?": ["Edit the question", "Answer again", ...orders, "Move to the top", "Move to the bottom", "Remove…"],
        "Changing?": ["Edit the question", "Write the answer", ...orders, "Move to the top", "Remove…"],
      },
      nothing: ["Mine?", "Theirs?"],
    },
    {
      who: "the team's lead",
      list: withQuestions(all),
      offers: {
        "Open?": ["Link an investigation", "Suggest a change", ...orders, "Move to the bottom"],
        "Done?": ["Link an investigation", "Suggest a change", "Not actually answered…", ...orders],
        "Changing?": ["Link an investigation", ...orders, "Move to the top"],
        "Mine?": ["Edit your suggestion"],
      },
      nothing: ["Theirs?"],
    },
    {
      who: "a hunter",
      list: withQuestions(all, { orders: false }),
      offers: {
        "Open?": ["Link an investigation", "Suggest a change"],
        "Done?": ["Link an investigation", "Suggest a change", "Not actually answered…"],
        "Changing?": ["Link an investigation"],
        "Mine?": ["Edit your suggestion"],
      },
      nothing: ["Theirs?"],
    },
  ])("offers $who only what they may do", async ({ list, offers, nothing }) => {
    openLists({ list });
    await loaded();

    for (const [text, items] of Object.entries(offers)) expect(await openMenu(text)).toEqual(items);
    for (const text of nothing)
      expect(within(asked(text)).queryByRole("button", { name: "More actions" })).not.toBeInTheDocument();
  });

  it("sets its priority at once, and marks the one it has", async () => {
    const api = openLists({ list: decided([open]), routes: { [`PUT ${Q}/level`]: open } });
    await loaded();

    await openMenu("Open?");
    expect(screen.getByRole("button", { name: "Priority: Medium" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Priority: High" })).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(screen.getByRole("button", { name: "Priority: Medium" })); // it is medium already
    await pick("Open?", "Priority: High");

    await waitFor(() => expect(latestToast()).toHaveTextContent("Priority set to high"));
    expect(api.called(`PUT ${AT}/questions/${open.id}/level`).map((c) => c.body)).toEqual([{ level: "high" }]);
    expect(within(asked("Open?")).getByRole("button", { name: "More actions" })).toHaveFocus();
  });

  it("says why its priority couldn't be set", async () => {
    openLists({
      list: decided([open]),
      routes: { [`PUT ${Q}/level`]: reply(404, { detail: "The question was not found" }) },
    });
    await loaded();

    await pick("Open?", "Priority: Low");

    await waitFor(() => expect(latestToast()).toHaveTextContent("The question was not found"));
  });

  it("opens and closes by keyboard, saying which question it is for", async () => {
    openLists({ list: decided([open, done]) });
    await loaded();
    const more = within(asked("Done?")).getByRole("button", { name: "More actions" });
    expect(more).toHaveAccessibleDescription("Done?");

    more.focus();
    await userEvent.keyboard("{Enter}");
    expect(more).toHaveAttribute("aria-expanded", "true");
    await userEvent.tab();
    expect(screen.getByRole("button", { name: "Edit the question" })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(more).toHaveFocus();
    expect(more).toHaveAttribute("aria-expanded", "false");
  });
});

describe("The plan page's button", () => {
  it.each([
    { who: "someone who decides", list: deciderPlanList(), verb: "Add", name: "Add to the plan" },
    { who: "a hunter", list: planList({ orders: false }), verb: "Suggest", name: "Suggest for the plan" },
  ])("is a menu for $who: $verb a hypothesis, or a question", async ({ list, verb, name }) => {
    openLists({ list });
    await loaded();

    expect(addButton()).toHaveAccessibleName(name);
    addButton().focus();
    await userEvent.keyboard("{Enter}");
    const items = within(addButton().parentElement!).getAllByRole("button").slice(1);
    expect(items.map((i) => i.textContent)).toEqual([`${verb} a hypothesis`, `${verb} a question`]);
    await userEvent.tab();
    await userEvent.tab();
    expect(nth(items, 1)).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(screen.getByRole("dialog", { name: `${verb} a question` })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(addButton()).toHaveFocus();
  });
});
