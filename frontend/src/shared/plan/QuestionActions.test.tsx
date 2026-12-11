// What is done with a question on a team's plan (SPEC 2.21): its answer, saying it isn't actually answered, its owner,
// and removing it.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { PlanQuestion } from "@shared/types";
import people from "../../test/fixtures/api/workspace-plan-people.json";
import { latestToast, nth, reply } from "../../test/render";
import { held } from "../../test/held";
import {
  ALICE,
  answered,
  deciderPlanList,
  hypothesis,
  planList,
  question,
  questionChange,
  reopened,
  worked,
} from "../../test/planList";
import { asked, AT, decider, hunter, loaded, openLists, pick, PLAN, questionsListed, row } from "./planTestKit";

const Q = `${PLAN}/questions/:id`;
const h = hypothesis({ text: "The actor keeps a way in" });
const open = question({ id: "pqn_q", text: "Any others?", hypothesis_id: h.id });
const done: PlanQuestion = { ...open, ...answered("No, only one.") };
const again: PlanQuestion = { ...open, ...reopened("Only FS-01 was searched.") };
const AT_Q = `${AT}/questions/${open.id}`;

const dialog = (name: string) => within(screen.getByRole("dialog", { name }));
const button = (name: string) => screen.getByRole("button", { name });
const gone = () => waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

interface Opening {
  /** The plan's only question. */
  q: PlanQuestion;
  routes?: Record<string, unknown>;
  /** The reader decides; a hunter who leads the team when not. */
  decides?: boolean;
}

/** A plan with one question. `save` is what a route does with the question on the server, and `become` is that with a
 * live update that tells of it. */
async function openOn({ q, routes, decides = true }: Opening) {
  let questions = [q];
  const make = decides ? deciderPlanList : planList;
  const list = () => make({ hypotheses: [h], questions });
  const api = openLists({ list, me: decides ? decider : hunter, routes });
  await loaded();
  const save = (...next: PlanQuestion[]): PlanQuestion | undefined => {
    questions = next;
    return next[0];
  };
  const become = async (...next: PlanQuestion[]): Promise<void> => {
    save(...next);
    await api.reload();
  };
  return { ...api, become, save };
}

const answer = () => screen.getByRole("textbox", { name: "Answer" });
const why = () => screen.getByRole("textbox", { name: "Why it is not actually answered" });
const menuButton = () => within(asked(open.text)).getByRole("button", { name: "More actions" });

describe("Answering a question", () => {
  it("writes its answer, which the row then shows", async () => {
    const api = await openOn({ q: open, routes: { [`POST ${Q}/answer`]: () => api.save(done) } });

    await pick(open.text, "Write the answer");
    expect(dialog("Write the answer").getByText(open.text)).toBeInTheDocument();
    expect(answer()).toHaveFocus();
    expect(answer()).toHaveValue("");
    expect(button("Save the answer")).toBeDisabled();
    await userEvent.type(answer(), "  No, only one.  ");
    await userEvent.click(button("Save the answer"));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Answer saved"));
    expect(api.called(`POST ${AT_Q}/answer`).map((c) => c.body)).toEqual([{ text: "No, only one." }]);
    await waitFor(() => expect(asked(open.text)).toHaveTextContent("Answer: No, only one."));
    expect(within(asked(open.text)).getByText("Answered")).toBeInTheDocument();
    expect(menuButton()).toHaveFocus();
  });

  it("answers it again, starting from the answer it has", async () => {
    const api = await openOn({ q: done, routes: { [`POST ${Q}/answer`]: done } });

    await pick(done.text, "Answer again");
    expect(answer()).toHaveValue("No, only one.");
    expect(button("Save the answer")).toBeDisabled();
    expect(screen.getByText("This is the answer it has.")).toBeInTheDocument();
    await userEvent.type(answer(), " So far.");
    await userEvent.click(button("Save the answer"));

    await waitFor(() =>
      expect(api.called(`POST ${AT_Q}/answer`).map((c) => c.body)).toEqual([{ text: "No, only one. So far." }]),
    );
  });

  it("says why it was reopened, and can stand by the same answer", async () => {
    const api = await openOn({ q: again, routes: { [`POST ${Q}/answer`]: done } });

    await pick(again.text, "Answer again");
    expect(dialog("Answer again").getByText("Only FS-01 was searched.")).toBeInTheDocument();
    expect(dialog("Answer again").getByText("Alice Hunter, 1h ago")).toBeInTheDocument();
    await userEvent.click(button("Save the answer"));

    await waitFor(() => expect(api.called(`POST ${AT_Q}/answer`).map((c) => c.body)).toEqual([{ text: "No." }]));
  });

  it("keeps what was written when it is refused, and says why", async () => {
    await openOn({
      q: open,
      routes: { [`POST ${Q}/answer`]: reply(422, { detail: "Keep the answer to 8000 characters" }) },
    });
    await pick(open.text, "Write the answer");
    await userEvent.type(answer(), "No.");
    await userEvent.click(button("Save the answer"));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Keep the answer to 8000 characters"));
    expect(answer()).toHaveValue("No.");
    expect(button("Save the answer")).toBeEnabled();
  });

  it("shows an answer that someone else gives meanwhile, and keeps what is being written", async () => {
    const api = await openOn({ q: open });
    await pick(open.text, "Write the answer");
    await userEvent.type(answer(), "Mine.");

    await api.become(done);

    expect(await dialog("Write the answer").findByText("Answered while you were writing")).toBeInTheDocument();
    expect(dialog("Write the answer").getByText("No, only one.")).toBeInTheDocument();
    expect(answer()).toHaveValue("Mine.");
    expect(button("Save the answer")).toBeEnabled();
  });

  it("sends once however often its button is pressed, and shows that it is working", async () => {
    const slow = held(done);
    await openOn({ q: open, routes: { [`POST ${Q}/answer`]: slow.handler } });
    await pick(open.text, "Write the answer");
    await userEvent.type(answer(), "No.");

    await userEvent.dblClick(button("Save the answer"));

    expect(slow.calls).toHaveLength(1);
    expect(button("Save the answer")).toBeDisabled();
    slow.release(0);
    await gone();
  });
});

describe("Saying that a question is not actually answered", () => {
  it("takes why, beside the answer it has, from anyone who reads the plan", async () => {
    const routes = { [`POST ${Q}/reopen`]: () => api.save(again) };
    const api = await openOn({ q: done, routes, decides: false });

    await pick(done.text, "Not actually answered…");
    const here = dialog("Not actually answered");
    expect(here.getByText("Its answer")).toBeInTheDocument();
    expect(here.getByText("No, only one.")).toBeInTheDocument();
    expect(why()).toHaveFocus();
    await userEvent.type(why(), "   ");
    expect(button("Reopen the question")).toBeDisabled(); // it has to say why
    await userEvent.type(why(), "Only FS-01 was searched.");
    await userEvent.click(button("Reopen the question"));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Question reopened"));
    expect(api.called(`POST ${AT_Q}/reopen`).map((c) => c.body)).toEqual([{ why: "Only FS-01 was searched." }]);
    await waitFor(() => expect(within(asked(done.text)).getByText("Reopened")).toBeInTheDocument());
  });

  it("shows the new answer when it is answered again meanwhile, and what was written stays", async () => {
    const api = await openOn({ q: done, decides: false });
    await pick(done.text, "Not actually answered…");
    await userEvent.type(why(), "Only one server.");

    await api.become({ ...done, ...answered("No, all of them.") });

    expect(await dialog("Not actually answered").findByText("No, all of them.")).toBeInTheDocument();
    expect(why()).toHaveValue("Only one server.");
  });

  it("can't be sent once it isn't marked as answered, and says so", async () => {
    const api = await openOn({ q: done });
    await pick(done.text, "Not actually answered…");
    await userEvent.type(why(), "Only one server.");

    await api.become(again);

    expect(await screen.findByText("It is no longer marked as answered.")).toBeInTheDocument();
    expect(button("Reopen the question")).toBeDisabled();
    expect(why()).toHaveValue("Only one server.");
  });

  it("keeps what was written when it is refused, and says why", async () => {
    const detail = "The question has just been answered. Read the new answer first";
    await openOn({ q: done, routes: { [`POST ${Q}/reopen`]: reply(409, { detail }) } });
    await pick(done.text, "Not actually answered…");
    await userEvent.type(why(), "Only one server.");
    await userEvent.click(button("Reopen the question"));

    await waitFor(() => expect(latestToast()).toHaveTextContent(detail));
    expect(why()).toHaveValue("Only one server.");
  });
});

describe("Choosing who owns a question", () => {
  const owner = () => screen.getByRole("combobox", { name: "Owner" });
  const alice = nth(people, 0);
  const routes = { [`GET ${PLAN}/people`]: people };

  it("offers the team and the Intel cell, by name, and nobody", async () => {
    const api = await openOn({ q: open, routes: { ...routes, [`PUT ${Q}/owner`]: open }, decides: false });

    await pick(open.text, "Change the owner");
    expect(dialog("Change the owner").getByText(open.text)).toBeInTheDocument();
    expect(await screen.findByRole("combobox", { name: "Owner" })).toHaveValue("");
    expect(
      within(owner())
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Nobody", ...people.map((p) => p.name)]);
    expect(button("Save")).toBeDisabled();
    await userEvent.selectOptions(owner(), alice.name);
    await userEvent.click(button("Save"));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Owner changed"));
    expect(api.called(`PUT ${AT_Q}/owner`).map((c) => c.body)).toEqual([{ user_id: alice.id }]);
    await gone();
    expect(menuButton()).toHaveFocus();
  });

  it("takes its owner away", async () => {
    const q = { ...open, owner: { id: alice.id, name: alice.name } };
    const api = await openOn({ q, routes: { ...routes, [`PUT ${Q}/owner`]: q } });
    await pick(q.text, "Change the owner");
    expect(await screen.findByRole("combobox", { name: "Owner" })).toHaveValue(alice.id);

    await userEvent.selectOptions(owner(), "Nobody");
    await userEvent.click(button("Save"));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Nobody owns the question now"));
    expect(api.called(`PUT ${AT_Q}/owner`).map((c) => c.body)).toEqual([{ user_id: null }]);
  });

  it("has nothing to save when someone else changed the owner while it was open", async () => {
    const q = { ...open, owner: { id: alice.id, name: alice.name } };
    const other = people.find((p) => p.id !== alice.id)!;
    const { become } = await openOn({ q, routes });
    await pick(q.text, "Change the owner");
    expect(await screen.findByRole("combobox", { name: "Owner" })).toHaveValue(alice.id);

    await become({ ...q, owner: other });

    await waitFor(() => expect(owner()).toHaveValue(other.id));
    expect(button("Save")).toBeDisabled();
  });

  it("names an owner who has left, until another is chosen", async () => {
    await openOn({ q: { ...open, owner: { id: "usr_left", name: "Pat Planner" } }, routes });
    await pick(open.text, "Change the owner");

    expect(await screen.findByRole("option", { name: "Pat Planner (has left)" })).toBeInTheDocument();
    expect(owner()).toHaveValue("usr_left");
    expect(button("Save")).toBeDisabled();
  });

  it("shows that the people are loading, and says why they didn't load, with another try", async () => {
    const slow = held(people);
    await openOn({ q: open, routes: { [`GET ${PLAN}/people`]: slow.handler } });
    await pick(open.text, "Change the owner");
    expect(dialog("Change the owner").getByText("Loading…")).toBeInTheDocument();
    slow.release(0, reply(500, { detail: "The server stopped." }));

    expect(await dialog("Change the owner").findByText("Could not load who can own it")).toBeInTheDocument();
    expect(button("Save")).toBeDisabled();
    await userEvent.click(button("Try again"));
    await waitFor(() => expect(slow.waiting()).toBe(1));
    slow.release(1);
    expect(await screen.findByRole("combobox", { name: "Owner" })).toBeInTheDocument();
  });

  it("keeps the choice when it is refused, and says why", async () => {
    const detail = "Choose someone on the team or in the Fusion cell to own the question";
    await openOn({ q: open, routes: { ...routes, [`PUT ${Q}/owner`]: reply(422, { detail }) } });
    await pick(open.text, "Change the owner");
    await screen.findByRole("combobox", { name: "Owner" });
    await userEvent.selectOptions(owner(), ALICE.name!);
    await userEvent.click(button("Save"));

    await waitFor(() => expect(latestToast()).toHaveTextContent(detail));
    expect(owner()).toHaveValue(alice.id);
  });
});

describe("Removing a question", () => {
  it("asks first, saying it is for good and for the whole team, and then takes it off the plan", async () => {
    const routes = {
      [`DELETE ${Q}`]: () => {
        api.save();
        return { ok: true };
      },
    };
    const api = await openOn({ q: open, routes });

    await pick(open.text, "Remove…");
    const confirm = dialog("Remove this question?");
    expect(confirm.getByText(open.text)).toBeInTheDocument();
    expect(confirm.getByText("It is removed from the plan for good, for the whole team.")).toBeInTheDocument();
    expect(api.called(`DELETE ${AT_Q}`)).toHaveLength(0);
    await userEvent.click(confirm.getByRole("button", { name: "Remove for good" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Question removed"));
    expect(api.called(`DELETE ${AT_Q}`)).toHaveLength(1);
    await gone();
    await waitFor(() => expect(questionsListed()).toEqual([]));
    // the row is gone with its menu: the focus goes to the hypothesis it was under
    await waitFor(() => expect(within(row(h.text)).getByRole("heading", { name: h.text })).toHaveFocus());
  });

  it("says that its answer goes with it, and that a change waiting on it is declined", async () => {
    await openOn({ q: { ...done, change: questionChange({ text: "x" }) } });

    await pick(done.text, "Remove…");

    expect(
      dialog("Remove this question?").getByText(
        "It is removed from the plan for good, for the whole team, with its answer. Alice Hunter's change to it, waiting for approval, is declined.",
      ),
    ).toBeInTheDocument();
  });

  it.each([
    { q: { ...open, rows: 3 }, says: "with its 3 technical questions." },
    { q: { ...done, rows: 1 }, says: "with its answer and its 1 technical question." },
  ])("says that its investigation plan goes $says", async ({ q, says }) => {
    await openOn({ q });

    await pick(q.text, "Remove…");

    expect(
      dialog("Remove this question?").getByText(`It is removed from the plan for good, for the whole team, ${says}`),
    ).toBeInTheDocument();
  });

  it.each([
    { what: "one investigation", n: 1, says: "The investigation that works it stays, no longer linked to it." },
    { what: "several", n: 2, says: "The investigations that work it stay, no longer linked to it." },
  ])("says what becomes of its links to $what", async ({ n, says }) => {
    await openOn({ q: { ...open, investigations: [worked(), worked()].slice(0, n) } });

    await pick(open.text, "Remove…");

    expect(
      dialog("Remove this question?").getByText(`It is removed from the plan for good, for the whole team. ${says}`),
    ).toBeInTheDocument();
  });

  it("leaves it alone when it is cancelled, and gives the focus back", async () => {
    const api = await openOn({ q: open });
    await pick(open.text, "Remove…");
    await userEvent.keyboard("{Escape}");

    await gone();
    expect(api.called(`DELETE ${AT_Q}`)).toHaveLength(0);
    expect(menuButton()).toHaveFocus();
  });

  it("stays open and says why when it is refused", async () => {
    await openOn({ q: open, routes: { [`DELETE ${Q}`]: reply(404, { detail: "The question was not found" }) } });

    await pick(open.text, "Remove…");
    await userEvent.click(dialog("Remove this question?").getByRole("button", { name: "Remove for good" }));

    expect(await dialog("Remove this question?").findByRole("alert")).toHaveTextContent("The question was not found");
  });
});
