import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { PlanHypothesis, PlanRequirements } from "@shared/types";
import { latestToast, nth, reply } from "../../test/render";
import { held } from "../../test/held";
import recordedRequirements from "../../test/fixtures/api/workspace-plan-requirements.json";
import {
  answered,
  change,
  deciderPlanList,
  hypothesis,
  LEE,
  planList,
  planTactics,
  question,
  questionChange,
  requirementIds,
  underRequirement,
} from "../../test/planList";
import { addButton, AT, decider, group, hunter, loaded, openLists, pickAdd, PLAN, row } from "./planTestKit";

const requirements = recordedRequirements as unknown as PlanRequirements;
const ADD = `POST ${PLAN}/hypotheses`;
const EDIT = `PATCH ${PLAN}/hypotheses/:id`;
const REMOVE = `DELETE ${PLAN}/hypotheses/:id`;

const dialog = (name: string) => within(screen.getByRole("dialog", { name }));
const words = () => screen.getByRole("textbox", { name: "What you think the actor did" });
const why = () => screen.getByRole("textbox", { name: "Why you think so (optional)" });
const tactic = () => screen.getByRole("combobox", { name: "Tactic" });
const requirement = (n: number) =>
  screen.getByRole("checkbox", { name: `${n}. ${nth(requirements.requirements, n - 1).text}` });
const button = (name: string) => screen.getByRole("button", { name });
const gone = () => waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

describe("Adding a hypothesis", () => {
  it("adds one at once for someone who decides: its words, tactic, why and requirements", async () => {
    const api = openLists({ list: deciderPlanList(), routes: { [ADD]: hypothesis() } });
    await loaded();

    await pickAdd("Add a hypothesis");
    expect(words()).toHaveFocus();
    expect(button("Add")).toBeDisabled(); // nothing written yet
    await userEvent.type(words(), "  The actor wipes disks  ");
    expect(button("Add")).toBeDisabled(); // no tactic yet
    await userEvent.selectOptions(tactic(), "impact");
    await userEvent.type(why(), "One was wiped.");
    await userEvent.click(requirement(2));
    await userEvent.click(button("Add"));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Hypothesis added"));
    expect(api.called(`POST ${AT}/hypotheses`).map((c) => c.body)).toEqual([
      {
        text: "The actor wipes disks",
        tactic: "impact",
        why: "One was wiped.",
        requirement_ids: requirementIds(2),
      },
    ]);
    await gone();
    expect(api.called(`GET ${AT}/list`)).toHaveLength(2); // the plan loads again
    expect(addButton()).toHaveFocus();
  });

  it("sends a hunter's for approval, saying who approves it", async () => {
    const api = openLists({ routes: { [ADD]: hypothesis({ state: "suggested" }) } });
    await loaded();

    await pickAdd("Suggest a hypothesis");
    expect(
      dialog("Suggest a hypothesis").getByText("Management or the Fusion cell approves it before it joins the plan."),
    ).toBeInTheDocument();
    expect(screen.queryByText("What testing has shown")).not.toBeInTheDocument();
    await userEvent.type(words(), "The actor wipes disks");
    await userEvent.selectOptions(tactic(), "impact");
    await userEvent.click(button("Send for approval"));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Hypothesis sent for approval"));
    expect(api.called(`POST ${AT}/hypotheses`)[0]!.body).toEqual({
      text: "The actor wipes disks",
      tactic: "impact",
      why: "",
      requirement_ids: [],
    });
  });

  it("starts under the tactic whose button was pressed", async () => {
    openLists();
    await loaded();

    await userEvent.click(
      within(group("Persistence")).getByRole("button", { name: "Suggest a hypothesis under Persistence" }),
    );

    expect(tactic()).toHaveValue("persistence");
    expect(within(tactic()).getByRole("option", { name: "Persistence: how the actor stays in" })).toBeInTheDocument();
    expect(within(tactic()).getAllByRole("option")).toHaveLength(planTactics().length); // nothing left to choose
  });

  it("offers every tactic the server lists, one BlueMeld has no words for by its name alone", async () => {
    const tactics = [{ id: "new-tactic", name: "New Tactic", ttp_reports: 0, not_expected: null }];
    openLists({ list: planList({ tactics }) });
    await loaded();

    await pickAdd("Suggest a hypothesis");

    expect(within(tactic()).getByRole("option", { name: "Choose a tactic" })).toBeInTheDocument();
    expect(within(tactic()).getByRole("option", { name: "New Tactic" })).toBeInTheDocument();
  });

  it("keeps what was written when it is refused, and says why", async () => {
    openLists({
      routes: { [ADD]: reply(409, { detail: "20 suggestions are waiting for approval on this plan" }) },
    });
    await loaded();

    await pickAdd("Suggest a hypothesis");
    await userEvent.type(words(), "The actor wipes disks");
    await userEvent.selectOptions(tactic(), "impact");
    await userEvent.type(why(), "One was wiped.");
    await userEvent.click(requirement(1));
    await userEvent.click(button("Send for approval"));

    await waitFor(() =>
      expect(latestToast()).toHaveTextContent("20 suggestions are waiting for approval on this plan"),
    );
    expect(words()).toHaveValue("The actor wipes disks");
    expect(tactic()).toHaveValue("impact");
    expect(why()).toHaveValue("One was wiped.");
    expect(requirement(1)).toBeChecked();
    expect(button("Send for approval")).toBeEnabled();
  });

  it("sends once however often its button is pressed, and shows that it is working", async () => {
    const slow = held(hypothesis());
    openLists({ list: deciderPlanList(), routes: { [ADD]: slow.handler } });
    await loaded();
    await pickAdd("Add a hypothesis");
    await userEvent.type(words(), "The actor wipes disks");
    await userEvent.selectOptions(tactic(), "impact");

    await userEvent.dblClick(button("Add"));

    expect(button("Add")).toBeDisabled();
    expect(slow.calls).toHaveLength(1);
    slow.release(0);
    await gone();
  });

  it("sends nothing when it is cancelled, by its button or Escape, and gives the focus back", async () => {
    const api = openLists();
    await loaded();
    for (const leave of [() => userEvent.click(button("Cancel")), () => userEvent.keyboard("{Escape}")]) {
      await pickAdd("Suggest a hypothesis");
      await userEvent.type(words(), "Never mind");
      await leave();
      await gone();
      expect(addButton()).toHaveFocus();
    }
    expect(api.called(`POST ${AT}/hypotheses`)).toHaveLength(0);
  });

  it("finds a requirement among twenty", async () => {
    const twenty = Array.from({ length: 20 }, (_, i) => ({
      ...nth(requirements.requirements, 0),
      id: `req_${i + 1}`,
      text: `Is host ${i + 1} clean?`,
    }));
    const api = openLists({
      routes: { [`GET ${PLAN}/requirements`]: { ...requirements, requirements: twenty }, [ADD]: hypothesis() },
    });
    await loaded();
    await pickAdd("Suggest a hypothesis");

    await userEvent.type(screen.getByRole("searchbox", { name: "Find a requirement" }), "host 17");
    await userEvent.click(screen.getByRole("checkbox", { name: "17. Is host 17 clean?" }));
    await userEvent.type(words(), "Host 17 is not");
    await userEvent.selectOptions(tactic(), "impact");
    await userEvent.click(button("Send for approval"));
    await waitFor(() =>
      expect(api.called(`POST ${AT}/hypotheses`)[0]?.body).toMatchObject({ requirement_ids: ["req_17"] }),
    );
  });

  it("says when there are no requirements to tick", async () => {
    openLists({ routes: { [`GET ${PLAN}/requirements`]: { ...requirements, requirements: [] } } });
    await loaded();

    await pickAdd("Suggest a hypothesis");

    expect(screen.getByText("There are no requirements yet.")).toBeInTheDocument();
  });

  it("says why the requirements didn't load, in their place, and is still of use", async () => {
    let down = true;
    const answer = () => (down ? reply(500, { detail: "The server stopped." }) : requirements);
    openLists({ routes: { [`GET ${PLAN}/requirements`]: answer } });
    await loaded();
    await pickAdd("Suggest a hypothesis");

    expect(await screen.findByText("Could not load the requirements")).toBeInTheDocument();
    await userEvent.type(words(), "The actor wipes disks");
    await userEvent.selectOptions(tactic(), "impact");
    expect(button("Send for approval")).toBeEnabled();
    down = false;
    await userEvent.click(button("Try again"));
    expect(await screen.findByRole("group", { name: "The requirements it would help answer" })).toBeInTheDocument();
    expect(words()).toHaveValue("The actor wipes disks");
  });
});

/** Open the dialog on the only hypothesis of a plan, from its row. */
async function edit(h: PlanHypothesis, decides: boolean, routes: Record<string, unknown> = {}) {
  const list = decides ? deciderPlanList({ hypotheses: [h] }) : planList({ hypotheses: [h] });
  const api = openLists({ list, routes: { [EDIT]: h, ...routes } });
  await loaded();
  await userEvent.click(within(row(h.text)).getByRole("button", { name: /^(Edit|Suggest a change)/ }));
  return api;
}

const onPlan = hypothesis({
  id: "phy_on_plan",
  text: "The actor hides",
  why: "Logs were cleared.",
  tactic: "defense-evasion",
  requirement_ids: requirementIds(1),
});

describe("Changing a hypothesis", () => {
  const sent = (api: Awaited<ReturnType<typeof edit>>) =>
    api.calls.filter((c) => c.method === "PATCH").map((c) => [c.path, c.body]);

  it("opens on what it says, and saves only what someone who decides changes", async () => {
    const api = await edit(onPlan, true);

    expect(dialog("Edit the hypothesis").getByRole("tab", { name: "Testing" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(words()).toHaveValue("The actor hides");
    expect(why()).toHaveValue("Logs were cleared.");
    expect(tactic()).toHaveValue("defense-evasion");
    expect(requirement(1)).toBeChecked();
    expect(button("Save")).toBeDisabled(); // nothing changed yet
    await userEvent.click(screen.getByRole("tab", { name: "Refuted" }));
    await userEvent.click(requirement(3));
    await userEvent.click(button("Save"));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Hypothesis saved"));
    expect(sent(api)).toEqual([
      [`${AT}/hypotheses/phy_on_plan`, { verdict: "refuted", requirement_ids: requirementIds(1, 3) }],
    ]);
    await gone();
  });

  it("can't be saved without words, or once a change is taken back", async () => {
    await edit(onPlan, true);

    await userEvent.type(words(), " well");
    expect(button("Save")).toBeEnabled();
    await userEvent.clear(words());
    expect(button("Save")).toBeDisabled();
    await userEvent.type(words(), "The actor hides ");
    expect(button("Save")).toBeDisabled();
  });

  it("sends a hunter's change for approval, with no verdict to set and nothing to remove", async () => {
    const api = await edit(onPlan, false);

    const here = dialog("Suggest a change to the hypothesis");
    expect(here.getByText("Management or the Fusion cell approves it before it changes the plan.")).toBeInTheDocument();
    expect(here.queryByRole("tab")).not.toBeInTheDocument();
    expect(here.queryByRole("button", { name: /Remove/ })).not.toBeInTheDocument();
    await userEvent.clear(why());
    await userEvent.selectOptions(tactic(), "persistence");
    await userEvent.click(button("Send for approval"));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Change sent for approval"));
    expect(sent(api)).toEqual([[`${AT}/hypotheses/phy_on_plan`, { why: "", tactic: "persistence" }]]);
  });

  it("opens on the hunter's own waiting change, and sends all it would change in its place", async () => {
    const h = { ...onPlan, change: change({ by: LEE, text: "The actor hides in logs", requirement_ids: [] }) };
    const api = await edit(h, false);

    expect(words()).toHaveValue("The actor hides in logs");
    expect(requirement(1)).not.toBeChecked();
    expect(
      screen.getByText("It replaces your change that is waiting. Management or the Fusion cell approves it."),
    ).toBeInTheDocument();
    expect(button("Send for approval")).toBeDisabled();
    await userEvent.type(why(), " Twice.");
    await userEvent.click(button("Send for approval"));

    await waitFor(() =>
      expect(sent(api)).toEqual([
        [
          `${AT}/hypotheses/phy_on_plan`,
          { text: "The actor hides in logs", why: "Logs were cleared. Twice.", requirement_ids: [] },
        ],
      ]),
    );
  });

  it("says to withdraw one's own change rather than send what the plan says already", async () => {
    await edit({ ...onPlan, change: change({ by: LEE, text: "The actor hides in logs" }) }, false);

    await userEvent.clear(words());
    await userEvent.type(words(), onPlan.text);

    expect(button("Send for approval")).toBeDisabled();
    expect(screen.getByText("The plan says this already. Withdraw your change to take it back.")).toBeInTheDocument();
  });

  it("starts from the plan when the waiting change is someone else's, for someone who decides", async () => {
    await edit({ ...onPlan, change: change({ text: "Alice's words" }) }, true);

    expect(words()).toHaveValue("The actor hides");
  });

  it("lets a hunter write their own suggestion again, under its id", async () => {
    const h = { ...onPlan, id: "phy_mine", state: "suggested" as const, by: LEE };
    const api = await edit(h, false);

    expect(dialog("Edit your suggestion").getByText(/^It replaces your suggestion\./)).toBeInTheDocument();
    await userEvent.type(words(), " well");
    await userEvent.click(button("Send for approval"));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Hypothesis sent for approval"));
    expect(sent(api)).toEqual([[`${AT}/hypotheses/phy_mine`, { text: "The actor hides well" }]]);
  });

  it("keeps what was written when it is refused, and says why", async () => {
    await edit(onPlan, false, {
      [EDIT]: reply(409, { detail: "Alice Hunter's change is waiting for approval" }),
    });

    await userEvent.type(words(), " well");
    await userEvent.click(button("Send for approval"));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Alice Hunter's change is waiting for approval"));
    expect(words()).toHaveValue("The actor hides well");
  });

  it("leaves out a requirement closed while it was open, which it no longer lists", async () => {
    let listed = requirements.requirements;
    const h = { ...onPlan, requirement_ids: requirementIds(1, 2) };
    const api = await edit(h, true, {
      [`GET ${PLAN}/requirements`]: () => ({ ...requirements, requirements: listed }),
    });
    await userEvent.click(requirement(3));

    listed = listed.filter((r) => r.id !== requirementIds(1)[0]);
    await api.reload();
    await waitFor(() => expect(screen.getAllByRole("checkbox")).toHaveLength(3));
    await userEvent.click(button("Save"));

    await waitFor(() =>
      expect(sent(api)).toEqual([[`${AT}/hypotheses/phy_on_plan`, { requirement_ids: requirementIds(2, 3) }]]),
    );
  });

  it("keeps what is being written as the plan changes under it", async () => {
    let list = deciderPlanList({ hypotheses: [onPlan] });
    const api = openLists({ list: () => list, me: hunter, routes: { [EDIT]: onPlan } });
    await loaded();
    await userEvent.click(within(row(onPlan.text)).getByRole("button", { name: "Edit the hypothesis" }));
    await userEvent.type(why(), " Twice.");

    list = deciderPlanList({ hypotheses: [{ ...onPlan, text: "Someone else's words" }] });
    await api.reload();
    expect(why()).toHaveValue("Logs were cleared. Twice.");
    await userEvent.click(button("Save"));

    // only what this person changed is sent, so it doesn't undo what the other did
    await waitFor(() =>
      expect(sent(api)).toEqual([[`${AT}/hypotheses/phy_on_plan`, { why: "Logs were cleared. Twice." }]]),
    );
  });
});

describe("A hypothesis that changes while its dialog is open", () => {
  it("becomes a change to it once the hunter's own suggestion is approved", async () => {
    const own = hypothesis({ id: "phy_own", text: "The actor hides", state: "suggested", by: LEE });
    let list = planList({ hypotheses: [own] });
    const api = openLists({ list: () => list, routes: { [EDIT]: own } });
    await loaded();
    await userEvent.click(button("Edit your suggestion"));
    await userEvent.type(words(), " well");

    list = planList({ hypotheses: [{ ...own, state: "current" }] });
    await api.reload();

    const here = within(await screen.findByRole("dialog", { name: "Suggest a change to the hypothesis" }));
    expect(here.getByText("Management or the Fusion cell approves it before it changes the plan.")).toBeInTheDocument();
    expect(words()).toHaveValue("The actor hides well");
    await userEvent.click(button("Send for approval"));
    await waitFor(() => expect(latestToast()).toHaveTextContent("Change sent for approval"));
  });

  it("names the change that came in meanwhile before it is removed", async () => {
    let list = deciderPlanList({ hypotheses: [onPlan] });
    const api = openLists({ list: () => list, me: decider });
    await loaded();
    await userEvent.click(button("Edit the hypothesis"));

    list = deciderPlanList({ hypotheses: [{ ...onPlan, change: change({ text: "Alice's words" }) }] });
    await api.reload();
    await waitFor(() => expect(row(onPlan.text)).toHaveTextContent("Waiting for approval"));
    await userEvent.click(button("Remove from the plan…"));

    expect(dialog("Remove this hypothesis?").getByText(/Alice Hunter's change to it/)).toBeInTheDocument();
  });

  it("keeps what was written, and says why it can't be saved, when someone removed it", async () => {
    let list = deciderPlanList({ hypotheses: [onPlan] });
    const api = openLists({
      list: () => list,
      me: decider,
      routes: { [EDIT]: reply(404, { detail: "The hypothesis was not found" }) },
    });
    await loaded();
    await userEvent.click(button("Edit the hypothesis"));
    await userEvent.type(words(), " well");

    list = deciderPlanList({ hypotheses: [] });
    await api.reload();
    await userEvent.click(button("Save"));

    await waitFor(() => expect(latestToast()).toHaveTextContent("The hypothesis was not found"));
    expect(words()).toHaveValue("The actor hides well");
  });
});

describe("Removing a hypothesis", () => {
  it("asks first, saying it is for the whole team, and then takes it off the plan", async () => {
    const api = await edit(onPlan, true, { [REMOVE]: { ok: true } });

    await userEvent.click(button("Remove from the plan…"));
    const confirm = dialog("Remove this hypothesis?");
    expect(confirm.getByText(onPlan.text)).toBeInTheDocument();
    expect(confirm.getByText("It is removed from the plan for the whole team.")).toBeInTheDocument();
    expect(api.called(`DELETE ${AT}/hypotheses/${onPlan.id}`)).toHaveLength(0);
    await userEvent.click(confirm.getByRole("button", { name: "Remove" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Hypothesis removed"));
    expect(api.called(`DELETE ${AT}/hypotheses/${onPlan.id}`)).toHaveLength(1);
    await gone();
  });

  it("says whose change goes with it", async () => {
    await edit({ ...onPlan, change: change({ text: "Alice's words" }) }, true);

    await userEvent.click(button("Remove from the plan…"));

    expect(
      dialog("Remove this hypothesis?").getByText(
        "It is removed from the plan for the whole team. Alice Hunter's change to it, waiting for approval, is declined.",
      ),
    ).toBeInTheDocument();
  });

  it("can't be pressed while questions sit under it, and says what to do first", async () => {
    let list = deciderPlanList({
      hypotheses: [onPlan],
      questions: [question({ hypothesis_id: onPlan.id }), question({ hypothesis_id: onPlan.id, ...answered() })],
    });
    const api = openLists({ list: () => list, me: decider, routes: { [REMOVE]: { ok: true } } });
    await loaded();
    await userEvent.click(within(row(onPlan.text)).getByRole("button", { name: "Edit the hypothesis" }));

    const remove = button("Remove from the plan…");
    expect(remove).toHaveAttribute("aria-disabled", "true");
    expect(remove).toHaveAccessibleDescription("To remove it, move or remove its 2 questions first.");
    await userEvent.click(remove);
    expect(dialog("Edit the hypothesis").getByText(/^To remove it, move or remove/)).toBeInTheDocument();

    // someone removes them meanwhile: now it can
    list = deciderPlanList({ hypotheses: [onPlan] });
    await api.reload();
    await waitFor(() => expect(button("Remove from the plan…")).not.toHaveAttribute("aria-disabled"));
    await userEvent.click(button("Remove from the plan…"));
    await userEvent.click(dialog("Remove this hypothesis?").getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(api.called(`DELETE ${AT}/hypotheses/${onPlan.id}`)).toHaveLength(1));
  });

  it.each([
    {
      n: 1,
      says: "It is removed from the plan for the whole team. The question suggested under it is declined.",
    },
    {
      n: 2,
      says: "It is removed from the plan for the whole team. The 2 questions suggested under it are declined.",
    },
  ])("says that the questions suggested under it are declined: $n", async ({ n, says }) => {
    const suggested = [
      question({ hypothesis_id: onPlan.id, state: "suggested" }),
      question({ ...underRequirement(1), change: questionChange({ hypothesis_id: onPlan.id }) }), // one to move here
    ];
    openLists({ list: deciderPlanList({ hypotheses: [onPlan], questions: suggested.slice(0, n) }) });
    await loaded();
    await userEvent.click(within(row(onPlan.text)).getByRole("button", { name: "Edit the hypothesis" }));

    await userEvent.click(button("Remove from the plan…"));

    expect(dialog("Remove this hypothesis?").getByText(says)).toBeInTheDocument();
  });

  it("goes back to the form, with what was written, when it is cancelled", async () => {
    const api = await edit(onPlan, true);
    await userEvent.type(words(), " well");

    await userEvent.click(button("Remove from the plan…"));
    await userEvent.keyboard("{Escape}");

    expect(dialog("Edit the hypothesis").getByRole("button", { name: "Save" })).toBeEnabled();
    expect(words()).toHaveValue("The actor hides well");
    expect(api.calls.filter((c) => c.method === "DELETE")).toEqual([]);
  });

  it("stays open and says why when it is refused", async () => {
    await edit(onPlan, true, { [REMOVE]: reply(404, { detail: "The hypothesis was not found" }) });

    await userEvent.click(button("Remove from the plan…"));
    await userEvent.click(dialog("Remove this hypothesis?").getByRole("button", { name: "Remove" }));

    expect(await dialog("Remove this hypothesis?").findByRole("alert")).toHaveTextContent(
      "The hypothesis was not found",
    );
  });
});
