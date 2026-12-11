// A review's checks in the coach's panel (SPEC 5), read against the plan as it is now: one the plan has answered since,
// or about something gone from it, has nothing left to do and doesn't count; and once the reader does what a check
// asks, the focus comes to the check.
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { nth } from "../../test/render";
import teamList from "../../test/fixtures/api/workspace-plan-list.json";
import top from "../../test/fixtures/api/workspace-plan.json";
import { coachWith, offlineReview, openCoach, pressCoach } from "./coachTestKit";

const checks = (panel: HTMLElement): HTMLElement[] =>
  within(within(panel).getByRole("list", { name: "Checks" })).getAllByRole("listitem");

describe("a review's checks", () => {
  it("show those still open first and count only them; one done since or gone has no button (regression: a second click added a duplicate)", async () => {
    const tested = nth(teamList.hypotheses, 2); // has a question on the plan now
    openCoach({
      coach: coachWith({
        runs: [
          {
            ...offlineReview,
            checks: [
              { kind: "hypothesis_no_question", hypothesis_id: tested.id, text: tested.text, tactic: tested.tactic },
              { kind: "assumption_untested", known_id: "pkn_gone", text: "Gone since" },
              { kind: "tactic_reports", tactic: "execution", reports: 1 },
            ],
          },
        ],
      }),
    });
    const panel = await pressCoach();

    const items = await waitFor(() => checks(panel));
    expect(items.map((i) => within(i).queryByRole("button")?.textContent ?? null)).toEqual([
      "Suggest a hypothesis",
      null,
      null,
    ]);
    expect(nth(items, 0)).toHaveTextContent("Execution has 1 TTP report and no hypothesis.");
    expect(nth(items, 1)).toHaveTextContent("Done: A question under it is on the plan now.");
    expect(nth(items, 2)).toHaveTextContent("It has left the plan.");
    expect(within(panel).getByRole("heading", { name: /Checks/ })).toHaveTextContent(/^Checks 1Reviewed/);
  });

  it("give the focus to the check once its button goes with what the dialog sent (regression: it was lost)", async () => {
    const untested = nth(top.assumptions, 0);
    let sent = false;
    const waiting = { id: "pqn_new", text: "Who wrote the task?", state: "suggested", status: "open" };
    openCoach({
      plan: () => ({
        ...top,
        assumptions: top.assumptions.map((a) => (a.id === untested.id && sent ? { ...a, question: waiting } : a)),
      }),
      routes: {
        "POST /workspaces/:ws/plan/questions": () => {
          sent = true;
          return { ...nth(teamList.questions, 0), id: "pqn_new", state: "suggested" };
        },
      },
    });
    const panel = await pressCoach();
    const item = (await waitFor(() => checks(panel))).find((i) => i.textContent.includes(untested.text))!;
    await userEvent.click(within(item).getByRole("button", { name: "Suggest a question" }));
    const dialog = await screen.findByRole("dialog", { name: "Suggest a question" });
    await userEvent.type(
      within(dialog).getByRole("textbox", { name: /What the team needs to find out/ }),
      "Who wrote it?",
    );
    await userEvent.click(nth(within(dialog).getAllByRole("radio"), 0));

    await userEvent.click(within(dialog).getByRole("button", { name: "Send for approval" }));

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Suggest a question" })).not.toBeInTheDocument());
    const now = checks(panel).find((i) => i.textContent.includes(untested.text))!;
    expect(now).toHaveTextContent("A question that tests it waits for approval.");
    expect(within(now).queryByRole("button")).not.toBeInTheDocument();
    expect(now).toHaveFocus();
  });
});
