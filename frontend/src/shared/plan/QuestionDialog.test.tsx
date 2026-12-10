// Adding a question to a team's plan, and changing one (SPEC 2.21).
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { PlanQuestion, PlanRequirements } from "@shared/types";
import { latestToast, nth, reply } from "../../test/render";
import { held } from "../../test/held";
import recordedRequirements from "../../test/fixtures/api/workspace-plan-requirements.json";
import {
  ALICE,
  deciderPlanList,
  emptyPlanList,
  heaviestPlanList,
  hypothesis,
  LEE,
  planList,
  question,
  questionChange,
  requirementIds,
  underRequirement,
  UNBROKEN,
} from "../../test/planList";
import { addButton, asked, AT, decider, hunter, loaded, openLists, pick, pickAdd, PLAN, row } from "./planTestKit";

const requirements = recordedRequirements as unknown as PlanRequirements;
const ADD = `POST ${PLAN}/questions`;
const EDIT = `PATCH ${PLAN}/questions/:id`;

const inn = hypothesis({ id: "phy_in", text: "The actor phished its way in", tactic: "initial-access" });
const stays = hypothesis({ id: "phy_stays", text: "The actor keeps a way in", tactic: "persistence" });
const hypotheses = [inn, stays];

const dialog = (name: string) => within(screen.getByRole("dialog", { name }));
const words = () => screen.getByRole("textbox", { name: "What the team needs to find out" });
const place = (name: string) => screen.getByRole("radio", { name });
const requirement = (n: number) => `${n}. ${nth(requirements.requirements, n - 1).text}`;
const button = (name: string) => screen.getByRole("button", { name });
const gone = () => waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
const sent = (api: ReturnType<typeof openLists>, method: "POST" | "PATCH") =>
  api.calls.filter((c) => c.method === method).map((c) => [c.path, c.body]);

describe("Adding a question", () => {
  it("adds one at once for someone who decides: its words, its priority and what it sits under", async () => {
    const api = openLists({ list: deciderPlanList({ hypotheses }), routes: { [ADD]: question() } });
    await loaded();

    await pickAdd("Add a question");
    expect(words()).toHaveFocus();
    expect(screen.getByRole("tab", { name: "Medium" })).toHaveAttribute("aria-selected", "true");
    expect(button("Add")).toBeDisabled(); // nothing written yet
    await userEvent.type(words(), "  Who else opened it?  ");
    expect(button("Add")).toBeDisabled(); // nothing to sit under yet
    await userEvent.click(place(inn.text));
    await userEvent.click(screen.getByRole("tab", { name: "High" }));
    await userEvent.click(button("Add"));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Question added"));
    expect(sent(api, "POST")).toEqual([
      [`${AT}/questions`, { text: "Who else opened it?", level: "high", hypothesis_id: inn.id }],
    ]);
    await gone();
    expect(api.called(`GET ${AT}/list`)).toHaveLength(2); // the plan loads again
    expect(addButton()).toHaveFocus();
  });

  it("sends a hunter's for approval, saying who approves it, under the hypothesis whose button was pressed", async () => {
    const api = openLists({ list: planList({ hypotheses }), routes: { [ADD]: question({ state: "suggested" }) } });
    await loaded();

    await userEvent.click(within(row(stays.text)).getByRole("button", { name: "Suggest a question" }));
    const here = dialog("Suggest a question");
    expect(here.getByText("Management or the Fusion cell approves it before it joins the plan.")).toBeInTheDocument();
    expect(place(stays.text)).toBeChecked();
    expect(place(inn.text)).not.toBeChecked();
    await userEvent.type(words(), "Are there other tasks?");
    await userEvent.click(button("Send for approval"));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Question sent for approval"));
    expect(sent(api, "POST")).toEqual([
      [`${AT}/questions`, { text: "Are there other tasks?", level: "medium", hypothesis_id: stays.id }],
    ]);
    await gone();
    expect(within(row(stays.text)).getByRole("button", { name: "Suggest a question" })).toHaveFocus();
  });

  it("can be asked straight under a requirement, and under one thing alone", async () => {
    const api = openLists({ list: deciderPlanList({ hypotheses }), routes: { [ADD]: question() } });
    await loaded();
    await userEvent.click(within(row(inn.text)).getByRole("button", { name: "Add a question" }));

    await userEvent.click(place(requirement(2)));
    expect(place(inn.text)).not.toBeChecked();
    await userEvent.type(words(), "Is it still active?");
    await userEvent.click(button("Add"));

    await waitFor(() =>
      expect(sent(api, "POST")).toEqual([
        [`${AT}/questions`, { text: "Is it still active?", level: "medium", requirement_id: requirementIds(2)[0] }],
      ]),
    );
  });

  it("offers the hypotheses on the plan under their tactics, then the requirements, and none only suggested", async () => {
    const idea = hypothesis({ text: "An idea", state: "suggested" });
    openLists({ list: planList({ hypotheses: [stays, inn, idea] }) });
    await loaded();
    await pickAdd("Suggest a question");

    const all = within(
      screen.getByRole("radiogroup", { name: "The hypothesis it tests, or the requirement it would help answer" }),
    );
    expect(all.getAllByRole("group").map((g) => g.textContent)).toEqual([
      `Initial access${inn.text}`,
      `Persistence${stays.text}`,
      `Straight under a requirement${[1, 2, 3, 4].map(requirement).join("")}`,
    ]);
  });

  it("finds what it sits under among a hundred hypotheses", async () => {
    const list = heaviestPlanList({ decides: true });
    const api = openLists({ list, routes: { [ADD]: question() } });
    await loaded();
    await pickAdd("Add a question");
    expect(screen.getAllByRole("radio")).toHaveLength(104);

    await userEvent.type(screen.getByRole("searchbox", { name: "Find a hypothesis or a requirement" }), "group 41");
    await userEvent.click(screen.getByRole("radio"));
    await userEvent.type(words(), UNBROKEN);
    await userEvent.click(button("Add"));

    const found = list.hypotheses.find((x) => x.text.endsWith("group 41"))!;
    await waitFor(() =>
      expect(sent(api, "POST")).toEqual([
        [`${AT}/questions`, { text: UNBROKEN, level: "medium", hypothesis_id: found.id }],
      ]),
    );
  });

  it("says what to do first when there is nothing to put it under", async () => {
    openLists({
      list: emptyPlanList({ decides: true }),
      routes: { [`GET ${PLAN}/requirements`]: { ...requirements, requirements: [] } },
    });
    await loaded();
    await pickAdd("Add a question");
    await userEvent.type(words(), "Who?");

    expect(
      screen.getByText("There is nothing to put it under yet: add a hypothesis or a requirement first."),
    ).toBeInTheDocument();
    expect(button("Add")).toBeDisabled();
  });

  it("keeps what was written when it is refused, and says why", async () => {
    openLists({
      list: planList({ hypotheses }),
      routes: { [ADD]: reply(409, { detail: "20 suggestions are waiting for approval on this plan" }) },
    });
    await loaded();
    await pickAdd("Suggest a question");
    await userEvent.type(words(), "Who else opened it?");
    await userEvent.click(place(inn.text));
    await userEvent.click(screen.getByRole("tab", { name: "Low" }));
    await userEvent.click(button("Send for approval"));

    await waitFor(() =>
      expect(latestToast()).toHaveTextContent("20 suggestions are waiting for approval on this plan"),
    );
    expect(words()).toHaveValue("Who else opened it?");
    expect(place(inn.text)).toBeChecked();
    expect(screen.getByRole("tab", { name: "Low" })).toHaveAttribute("aria-selected", "true");
    expect(button("Send for approval")).toBeEnabled();
  });

  it("sends once however often its button is pressed, and shows that it is working", async () => {
    const slow = held(question());
    openLists({ list: deciderPlanList({ hypotheses }), routes: { [ADD]: slow.handler } });
    await loaded();
    await userEvent.click(within(row(inn.text)).getByRole("button", { name: "Add a question" }));
    await userEvent.type(words(), "Who?");

    await userEvent.dblClick(button("Add"));

    expect(button("Add")).toBeDisabled();
    expect(slow.calls).toHaveLength(1);
    slow.release(0);
    await gone();
  });

  it("is written and sent by keyboard", async () => {
    const api = openLists({ list: deciderPlanList({ hypotheses }), routes: { [ADD]: question() } });
    await loaded();
    within(row(inn.text)).getByRole("button", { name: "Add a question" }).focus();
    await userEvent.keyboard("{Enter}");

    await userEvent.keyboard("Who?");
    await userEvent.tab(); // High
    await userEvent.keyboard("{Enter}");
    for (let i = 0; i < 3; i++) await userEvent.tab(); // Medium, Low, then the choice that is made
    expect(place(inn.text)).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    expect(place(stays.text)).toBeChecked();
    for (let i = 0; i < 2; i++) await userEvent.tab(); // Cancel, then Add
    await userEvent.keyboard("{Enter}");

    await waitFor(() =>
      expect(sent(api, "POST")).toEqual([
        [`${AT}/questions`, { text: "Who?", level: "high", hypothesis_id: stays.id }],
      ]),
    );
  });

  it("sends nothing when it is cancelled, and gives the focus back", async () => {
    const api = openLists({ list: planList({ hypotheses }) });
    await loaded();
    for (const leave of [() => userEvent.click(button("Cancel")), () => userEvent.keyboard("{Escape}")]) {
      await pickAdd("Suggest a question");
      await userEvent.type(words(), "Never mind");
      await leave();
      await gone();
      expect(addButton()).toHaveFocus();
    }
    expect(sent(api, "POST")).toEqual([]);
  });

  it("says why the requirements didn't load, and can still go under a hypothesis", async () => {
    let down = true;
    const answer = () => (down ? reply(500, { detail: "The server stopped." }) : requirements);
    openLists({ list: planList({ hypotheses }), routes: { [`GET ${PLAN}/requirements`]: answer } });
    await loaded();
    await pickAdd("Suggest a question");

    expect(await dialog("Suggest a question").findByText("Could not load the requirements")).toBeInTheDocument();
    await userEvent.type(words(), "Who?");
    await userEvent.click(place(inn.text));
    expect(button("Send for approval")).toBeEnabled();
    down = false;
    await userEvent.click(dialog("Suggest a question").getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("radio", { name: requirement(1) })).toBeInTheDocument();
    expect(words()).toHaveValue("Who?");
    expect(place(inn.text)).toBeChecked();
  });

  it("can't be sent once the hypothesis it was to sit under is gone, until another is chosen", async () => {
    let list = deciderPlanList({ hypotheses });
    const { reload } = openLists({ list: () => list, me: decider });
    await loaded();
    await userEvent.click(within(row(inn.text)).getByRole("button", { name: "Add a question" }));
    await userEvent.type(words(), "Who?");
    expect(button("Add")).toBeEnabled();

    list = deciderPlanList({ hypotheses: [stays] });
    await reload();

    await waitFor(() => expect(button("Add")).toBeDisabled());
    expect(words()).toHaveValue("Who?");
    await userEvent.click(place(stays.text));
    expect(button("Add")).toBeEnabled();
  });
});

const onPlan = question({ id: "pqn_on_plan", text: "Who signed in?", hypothesis_id: inn.id });

/** Open the dialog on a plan's only question, from its menu. */
async function edit(q: PlanQuestion, decides: boolean, routes: Record<string, unknown> = {}) {
  const list = (decides ? deciderPlanList : planList)({ hypotheses, questions: [q] });
  const api = openLists({ list, routes: { [EDIT]: q, ...routes } });
  await loaded();
  const label = decides ? "Edit the question" : "Suggest a change";
  await pick(q.text, q.state === "suggested" ? "Edit your suggestion" : label);
  return api;
}

describe("Changing a question", () => {
  it("opens on what it says, and saves only what someone who decides changes", async () => {
    const api = await edit(onPlan, true);

    const here = dialog("Edit the question");
    expect(words()).toHaveValue("Who signed in?");
    expect(place(inn.text)).toBeChecked();
    expect(here.queryByText("Priority")).not.toBeInTheDocument(); // that is the row's menu's, and the order's
    expect(button("Save")).toBeDisabled(); // nothing changed yet
    await userEvent.click(place(stays.text));
    await userEvent.click(button("Save"));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Question saved"));
    expect(sent(api, "PATCH")).toEqual([[`${AT}/questions/pqn_on_plan`, { hypothesis_id: stays.id }]]);
    await gone();
    expect(within(asked(onPlan.text)).getByRole("button", { name: "More actions" })).toHaveFocus();
  });

  it("can't be saved without words, or once a change is taken back", async () => {
    await edit(onPlan, true);

    await userEvent.type(words(), " And when?");
    expect(button("Save")).toBeEnabled();
    await userEvent.clear(words());
    expect(button("Save")).toBeDisabled();
    await userEvent.type(words(), "Who signed in? ");
    expect(button("Save")).toBeDisabled();
  });

  it("sends a hunter's change for approval", async () => {
    const api = await edit(onPlan, false);

    expect(
      dialog("Suggest a change to the question").getByText(
        "Management or the Fusion cell approves it before it changes the plan.",
      ),
    ).toBeInTheDocument();
    await userEvent.type(words(), " And when?");
    await userEvent.click(place(requirement(1)));
    await userEvent.click(button("Send for approval"));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Change sent for approval"));
    expect(sent(api, "PATCH")).toEqual([
      [`${AT}/questions/pqn_on_plan`, { text: "Who signed in? And when?", requirement_id: requirementIds(1)[0] }],
    ]);
  });

  it("opens on the hunter's own waiting change, and sends all it would change in its place", async () => {
    const own = questionChange({ by: LEE, hypothesis_id: stays.id });
    const api = await edit({ ...onPlan, change: own }, false);

    expect(place(stays.text)).toBeChecked();
    expect(
      screen.getByText("It replaces your change that is waiting. Management or the Fusion cell approves it."),
    ).toBeInTheDocument();
    expect(button("Send for approval")).toBeDisabled();
    await userEvent.type(words(), " And when?");
    await userEvent.click(button("Send for approval"));

    await waitFor(() =>
      expect(sent(api, "PATCH")).toEqual([
        [`${AT}/questions/pqn_on_plan`, { text: "Who signed in? And when?", hypothesis_id: stays.id }],
      ]),
    );
  });

  it("says to withdraw one's own change rather than send what the plan says already", async () => {
    await edit({ ...onPlan, change: questionChange({ by: LEE, hypothesis_id: stays.id }) }, false);

    await userEvent.click(place(inn.text));

    expect(button("Send for approval")).toBeDisabled();
    expect(screen.getByText("The plan says this already. Withdraw your change to take it back.")).toBeInTheDocument();
  });

  it("starts from the plan when the waiting change is someone else's, for someone who decides", async () => {
    await edit({ ...onPlan, change: questionChange({ by: ALICE, text: "Alice's words?" }) }, true);

    expect(words()).toHaveValue("Who signed in?");
  });

  it("lets a hunter write their own suggestion again, under its id", async () => {
    const api = await edit({ ...onPlan, id: "pqn_mine", state: "suggested", by: LEE }, false);

    const here = dialog("Edit your suggestion");
    expect(here.getByText(/^It replaces your suggestion\./)).toBeInTheDocument();
    expect(here.queryByText("Priority")).not.toBeInTheDocument();
    await userEvent.type(words(), " And when?");
    await userEvent.click(button("Send for approval"));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Question sent for approval"));
    expect(sent(api, "PATCH")).toEqual([[`${AT}/questions/pqn_mine`, { text: "Who signed in? And when?" }]]);
  });

  it("leaves one under a requirement that has closed where it is", async () => {
    // the first requirement is on the list no more, though the question is under it still
    const closed = underRequirement(1, false);
    const left = { ...requirements, requirements: requirements.requirements.slice(1) };
    const q = question({ id: "pqn_on_plan", text: "Who signed in?", ...closed });
    const api = await edit(q, true, { [`GET ${PLAN}/requirements`]: left });

    const here = screen.getByRole("radio", { name: new RegExp(closed.requirement!.text.replace("?", "\\?")) });
    expect(here).toBeChecked();
    expect(here.closest("label")).toHaveTextContent(/Closed$/);
    await userEvent.type(words(), " And when?");
    await userEvent.click(button("Save"));

    await waitFor(() =>
      expect(sent(api, "PATCH")).toEqual([[`${AT}/questions/pqn_on_plan`, { text: "Who signed in? And when?" }]]),
    );
  });

  it("keeps what was written when it is refused, and says why", async () => {
    await edit(onPlan, false, {
      [EDIT]: reply(409, { detail: "Alice Hunter's change to this question is waiting for approval" }),
    });

    await userEvent.type(words(), " And when?");
    await userEvent.click(button("Send for approval"));

    await waitFor(() =>
      expect(latestToast()).toHaveTextContent("Alice Hunter's change to this question is waiting for approval"),
    );
    expect(words()).toHaveValue("Who signed in? And when?");
  });
});

describe("A question that changes while its dialog is open", () => {
  it("keeps what is being written, and sends only that", async () => {
    let list = deciderPlanList({ hypotheses, questions: [onPlan] });
    const api = openLists({ list: () => list, me: hunter, routes: { [EDIT]: onPlan } });
    await loaded();
    await pick(onPlan.text, "Edit the question");
    await userEvent.click(place(stays.text));

    list = deciderPlanList({ hypotheses, questions: [{ ...onPlan, text: "Someone else's words?" }] });
    await api.reload();
    expect(await screen.findByText("Someone else's words?")).toBeInTheDocument();
    expect(place(stays.text)).toBeChecked();
    await userEvent.click(button("Save"));

    await waitFor(() =>
      expect(sent(api, "PATCH")).toEqual([[`${AT}/questions/pqn_on_plan`, { hypothesis_id: stays.id }]]),
    );
  });

  it("becomes a change to it once the hunter's own suggestion is approved", async () => {
    const own = question({ ...onPlan, id: "pqn_own", state: "suggested", by: LEE });
    let list = planList({ hypotheses, questions: [own] });
    const api = openLists({ list: () => list, routes: { [EDIT]: own } });
    await loaded();
    await pick(own.text, "Edit your suggestion");
    await userEvent.type(words(), " And when?");

    list = planList({ hypotheses, questions: [{ ...own, state: "current" }] });
    await api.reload();

    expect(await screen.findByRole("dialog", { name: "Suggest a change to the question" })).toBeInTheDocument();
    expect(words()).toHaveValue("Who signed in? And when?");
    await userEvent.click(button("Send for approval"));
    await waitFor(() => expect(latestToast()).toHaveTextContent("Change sent for approval"));
  });

  it("keeps what was written, and says why it can't be saved, when someone removed it", async () => {
    let list = deciderPlanList({ hypotheses, questions: [onPlan] });
    const api = openLists({
      list: () => list,
      me: decider,
      routes: { [EDIT]: reply(404, { detail: "The question was not found" }) },
    });
    await loaded();
    await pick(onPlan.text, "Edit the question");
    await userEvent.type(words(), " And when?");

    list = deciderPlanList({ hypotheses });
    await api.reload();
    await userEvent.click(button("Save"));

    await waitFor(() => expect(latestToast()).toHaveTextContent("The question was not found"));
    expect(words()).toHaveValue("Who signed in? And when?");
  });
});
