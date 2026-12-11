// Asking the coach about a team's plan, in its panel (SPEC 5): the person's questions and the coach's answers, oldest
// first; asking one; and the box disabled, with its reason, when asking can't work.
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { PlanCoachRun } from "@shared/types";
import { latestToast, reply } from "../../test/render";
import { askRun, coachWith, COACH, offlineReview, openCoach, pressCoach } from "./coachTestKit";
import { source } from "./planTestKit";

const ASKING = { model_available: true, source: "model" as const };
const box = (panel: HTMLElement) => within(panel).getByRole("textbox", { name: "Your question for the coach" });
const talk = (panel: HTMLElement) =>
  within(panel).getByRole("list", { name: "Your questions and the coach's answers" });

describe("asking the coach", () => {
  it("shows the person's questions and the coach's answers, oldest first, the answers formatted", async () => {
    const first = askRun("Which question first?");
    const second = askRun("What about the VPN?", { answer: "- Which accounts used the VPN on **20 September**?" });
    openCoach({ coach: coachWith({ ...ASKING, runs: [second, offlineReview, first] }) });
    const panel = await pressCoach();

    const items = [...(await waitFor(() => talk(panel))).children]; // the exchanges, not the items of an answer;
    expect(items.map((i) => i.querySelector(".plan-coach-question")?.textContent)).toEqual([
      "You asked: Which question first?",
      "You asked: What about the VPN?",
    ]);
    expect(within(items[0] as HTMLElement).getByText("Start with the beacon.").tagName).toBe("STRONG");
    expect(within(items[1] as HTMLElement).getByText("20 September").tagName).toBe("STRONG");
  });

  it("asks, clears the box, and shows the question while the coach reads the plan", async () => {
    let asked: PlanCoachRun | null = null;
    const api = openCoach({
      coach: () => coachWith({ ...ASKING, runs: asked ? [asked] : [] }),
      routes: {
        [`POST ${COACH}/ask`]: () => {
          asked = askRun("Which question first?", { status: "queued", answer: null });
          return asked;
        },
      },
    });
    const panel = await pressCoach();

    await userEvent.type(await waitFor(() => box(panel)), "Which question first?");
    await userEvent.click(within(panel).getByRole("button", { name: "Ask" }));

    expect(api.called(`POST /workspaces/${source.team.id}/plan/coach/ask`).map((c) => c.body)).toEqual([
      { question: "Which question first?" },
    ]);
    await waitFor(() => expect(box(panel)).toHaveValue(""));
    expect(await within(talk(panel)).findByRole("status")).toHaveTextContent("The coach is reading the plan…");
  });

  it("keeps what was typed when the question is refused, and says why", async () => {
    openCoach({
      coach: coachWith(ASKING),
      routes: {
        [`POST ${COACH}/ask`]: reply(429, {
          detail: "The coach is rate limited on this plan; try again in a few minutes",
        }),
      },
    });
    const panel = await pressCoach();

    await userEvent.type(await waitFor(() => box(panel)), "Which question first?");
    await userEvent.click(within(panel).getByRole("button", { name: "Ask" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("The coach is rate limited on this plan"));
    expect(box(panel)).toHaveValue("Which question first?");
  });

  it("has nothing to send until something is written", async () => {
    openCoach({ coach: coachWith(ASKING) });
    const panel = await pressCoach();

    expect(await within(panel).findByRole("button", { name: "Ask" })).toBeDisabled();
    await userEvent.type(box(panel), "   ");
    expect(within(panel).getByRole("button", { name: "Ask" })).toBeDisabled();
  });

  it("shows why an answer didn't come", async () => {
    const failed = askRun("Which first?", {
      status: "error",
      answer: null,
      error: "The model could not answer just now; ask again in a few minutes",
    });
    openCoach({ coach: coachWith({ ...ASKING, runs: [failed] }) });
    const panel = await pressCoach();

    expect(
      await within(panel).findByText("The model could not answer just now; ask again in a few minutes"),
    ).toBeInTheDocument();
  });

  it("shows a long conversation and long words whole, wrapping them", async () => {
    const unbroken = "x".repeat(80);
    const runs = Array.from({ length: 10 }, (_, i) =>
      askRun(`Question ${String(i)} ${unbroken}`, { answer: `- ${unbroken}` }),
    );
    openCoach({ coach: coachWith({ ...ASKING, runs }) });
    const panel = await pressCoach();

    const items = [...(await waitFor(() => talk(panel))).children]; // the exchanges, not the items of an answer;
    expect(items).toHaveLength(10);
    expect(items[0]).toHaveTextContent(`Question 9 ${unbroken}`);
  });

  it.each([
    [
      { model_available: false, source: "model" as const },
      "Asking needs a model, and none is available under this organization's model policy.",
    ],
    [
      { model_available: false, source: "bank" as const },
      "You chose the question bank for your coach, and asking about the plan needs a model.",
    ],
    [
      { ...ASKING, allowance: { per_hour: 10, used_hour: 10, per_day: 50, used_day: 10 } },
      "You have used your model allowance for this hour, so ask again later.",
    ],
    [
      { ...ASKING, allowance: { per_hour: 0, used_hour: 12, per_day: 50, used_day: 50 } },
      "You have used your model allowance for the last 24 hours, so ask again later.",
    ],
  ])("disables the box with its reason when asking can't work (%#)", async (state, reason) => {
    openCoach({ coach: coachWith(state) });
    const panel = await pressCoach();

    await waitFor(() => expect(box(panel)).toBeDisabled());
    expect(box(panel)).toHaveAccessibleDescription(reason);
    expect(within(panel).getByRole("button", { name: "Review again" })).toBeEnabled(); // a review still works
  });

  it("can be asked by keyboard alone", async () => {
    openCoach({
      coach: coachWith(ASKING),
      routes: { [`POST ${COACH}/ask`]: askRun("Which first?", { status: "queued", answer: null }) },
    });
    const panel = await pressCoach();
    await waitFor(() => box(panel));

    box(panel).focus();
    await userEvent.keyboard("Which first?");
    await userEvent.tab();
    expect(within(panel).getByRole("button", { name: "Ask" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");

    await waitFor(() => expect(box(panel)).toHaveValue(""));
    expect(screen.getByRole("dialog", { name: "Coach" })).toBeInTheDocument();
  });
});
