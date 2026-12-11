// The line at the top of a plan that leads a reader to their own questions (SPEC 2.21).
import { describe, expect, it } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Me, PlanQuestion } from "@shared/types";
import meIntel from "../../test/fixtures/api/me-intel-lead.json";
import requirements from "../../test/fixtures/api/workspace-plan-requirements.json";
import { mockApi, renderPage } from "../../test/render";
import { ALICE, answered, hypothesis, LEE, planList, question, reopened } from "../../test/planList";
import { PlanLists } from "./PlanLists";
import { address, hunter, LIST, loaded, PLAN, questionsListed, source, Whereabouts } from "./planTestKit";
import { YourQuestions } from "./YourQuestions";

const h = hypothesis();
const under = { hypothesis_id: h.id, owner: LEE };
const open = question({ ...under, text: "Open?" });
const again = question({ ...under, text: "Reopened?", ...reopened() });
const done = question({ ...under, text: "Answered?", ...answered() });
const idea = question({ ...under, text: "Suggested?", state: "suggested" });
const others = question({ ...under, text: "Alice's?", owner: ALICE });

async function openPlan(questions: PlanQuestion[], { me = hunter, at = "" } = {}) {
  mockApi({
    [`GET ${PLAN}/list`]: planList({ hypotheses: [h], questions }),
    [`GET ${PLAN}/requirements`]: requirements,
  });
  renderPage(
    <>
      <YourQuestions source={source} />
      <PlanLists source={source} />
      <Whereabouts />
    </>,
    { me, url: `/${at}` },
  );
  await loaded();
}

describe("One's own questions, at the top of a plan", () => {
  it("are counted while they are left to answer, and one press away in the order they are worked", async () => {
    await openPlan([others, done, open, again, idea], { at: "?tactic=impact" });

    await userEvent.click(screen.getByRole("link", { name: "2 of your questions are still open" }));

    expect(address()).toBe("?view=priority&open=1&mine=1"); // the whole plan's, whatever it was narrowed to
    expect(questionsListed()).toEqual(expect.arrayContaining(["Open?", "Reopened?"]));
    expect(questionsListed()).not.toEqual(expect.arrayContaining(["Alice's?"]));
    expect(screen.getByRole("heading", { name: LIST })).toHaveFocus();
  });

  it("are one when there is one", async () => {
    await openPlan([others, done, open]);

    expect(screen.getByRole("link", { name: "1 of your questions is still open" })).toBeInTheDocument();
  });

  it.each([
    { who: "a hunter whose questions are all answered", me: hunter, questions: [others, done, idea] },
    { who: "someone who owns none", me: meIntel as unknown as Me, questions: [others, open] },
  ])("aren't mentioned to $who", async ({ me, questions }) => {
    await openPlan(questions, { me });

    expect(screen.queryByRole("link", { name: /of your questions/ })).not.toBeInTheDocument();
  });
});
