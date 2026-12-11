// The coach's panel on a team's plan (SPEC 5): opening and closing it, its states, a review, and acting on a check.
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { PlanCoachCheck } from "@shared/types";
import { failOnce, latestToast, nth, reply } from "../../test/render";
import { QUEUED_POLL_MS } from "./coachData";
import {
  answeredReview,
  busyFor,
  coachWith,
  COACH,
  offlineReview,
  openCoach,
  pressCoach,
  recorded,
} from "./coachTestKit";
import managementList from "../../test/fixtures/api/management-workspace-plan-list.json";
import teamList from "../../test/fixtures/api/workspace-plan-list.json";
import top from "../../test/fixtures/api/workspace-plan.json";
import requirements from "../../test/fixtures/api/workspace-plan-requirements.json";
import { decider, source } from "./planTestKit";

const checks = (panel: HTMLElement): HTMLElement[] =>
  within(within(panel).getByRole("list", { name: "Checks" })).getAllByRole("listitem");

describe("the coach's panel", () => {
  it("opens from Coach, names its mode, and closes on Escape with the focus back on Coach", async () => {
    openCoach();
    const panel = await pressCoach();

    expect(within(panel).getByRole("heading", { name: "Coach" })).toBeInTheDocument();
    expect(await within(panel).findByText("Training mode")).toBeInTheDocument();
    expect(panel).toHaveTextContent("It suggests; nothing on the plan changes until someone acts on a suggestion.");
    await userEvent.keyboard("{Escape}");

    expect(screen.queryByRole("dialog", { name: "Coach" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Coach" })).toHaveFocus();
  });

  it("closes from its button too, the focus back on Coach", async () => {
    openCoach();
    const panel = await pressCoach();

    await userEvent.click(within(panel).getByRole("button", { name: "Close Coach" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Coach" })).toHaveFocus();
  });

  it("says it is loading, then shows a failure with Try again", async () => {
    openCoach({ coach: failOnce(recorded) });
    const panel = await pressCoach();

    expect(await within(panel).findByTestId("load-error")).toBeInTheDocument();
    await userEvent.click(within(panel).getByRole("button", { name: "Try again" }));

    expect(await within(panel).findByRole("button", { name: "Review again" })).toBeInTheDocument();
  });

  it("offers Review the plan as its one primary action before any review", async () => {
    openCoach({ coach: coachWith({ runs: [] }) });
    const panel = await pressCoach();

    const start = await within(panel).findByRole("button", { name: "Review the plan" });
    expect(start).toHaveClass("btn-primary");
    expect(within(panel).queryByRole("heading", { name: /Checks/ })).not.toBeInTheDocument();
    expect(panel).toHaveTextContent("A review lists what the plan doesn't cover yet:");
  });
});

describe("a review", () => {
  it("shows the checks of a review with no model, each in words, and why it has the checks alone", async () => {
    openCoach();
    const panel = await pressCoach();

    const items = await waitFor(() => checks(panel));
    expect(items.map((i) => nth([...i.querySelectorAll(".plan-coach-text")], 0).textContent)).toEqual([
      "Execution has 1 TTP report and no hypothesis.",
      "Nothing on the plan tests the assumption “The scheduled task on WKS-HR-02 belongs to the same actor.”",
      "Nothing on the plan tests the assumption “The backups were not touched.”",
      "Nothing on the plan tests the assumption “The actor was not inside before 21 September.”",
    ]);
    expect(nth(items, 0)).toHaveTextContent("It read: The TTP reports under Execution");
    expect(nth(items, 1)).toHaveTextContent("It read: What we know");
    const note = within(panel).getByText(
      "No model is available under this organization's model policy, so this review has the checks alone. An administrator sets the policy.",
    );
    expect(note.closest(".callout")).toHaveClass("callout-info"); // the kit's notice, not a check's card
    expect(within(panel).queryByRole("heading", { name: /Observations/ })).not.toBeInTheDocument();
  });

  it("shows the first five checks, then all of them, and says when the review was asked for", async () => {
    const assumptions = Array.from({ length: 7 }, (_, i) => ({
      ...nth(top.assumptions, 0),
      id: `pkn_${String(i)}`,
      text: `Assumption ${String(i)}`,
    }));
    const many = assumptions.map((a) => ({ kind: "assumption_untested" as const, known_id: a.id, text: a.text }));
    openCoach({
      coach: coachWith({ runs: [{ ...offlineReview, checks: many, asked_at: new Date().toISOString() }] }),
      plan: { ...top, assumptions },
    });
    const panel = await pressCoach();

    expect(await waitFor(() => checks(panel))).toHaveLength(5);
    expect(within(panel).getByRole("heading", { name: /Checks/ })).toHaveTextContent("Checks 7Reviewed just now");
    await userEvent.click(within(panel).getByRole("button", { name: "Show all 7" }));
    expect(checks(panel)).toHaveLength(7);
    await userEvent.click(within(panel).getByRole("button", { name: "Show the first five" }));
    expect(checks(panel)).toHaveLength(5);
  });

  it("says when the checks found nothing", async () => {
    openCoach({ coach: coachWith({ runs: [{ ...offlineReview, checks: [] }] }) });
    const panel = await pressCoach();

    expect(await within(panel).findByText("The checks found nothing to raise.")).toBeInTheDocument();
  });

  it("shows a model's observations, what each read, another reading, and that none changes the plan", async () => {
    openCoach({ coach: coachWith({ runs: [answeredReview()] }) });
    const panel = await pressCoach();

    const observations = await within(panel).findByRole("list", { name: "Observations" });
    expect(
      within(observations)
        .getAllByRole("listitem")
        .map((i) => i.textContent),
    ).toEqual([
      "Two questions under Initial access ask the same thing.It read: The questions under Initial access",
      "Nothing asks when the scheduled task first ran.It read: What we know",
    ]);
    expect(within(panel).getByRole("heading", { name: "Another reading 1" })).toBeInTheDocument(); // as the others
    expect(within(panel).getByRole("list", { name: "Another reading" })).toHaveTextContent(
      "What if the scheduled task is an administrator's",
    );
    expect(panel).toHaveTextContent(
      "This review: 4 open checks, 2 observations and another reading. None of it changes the plan.",
    );
  });

  it("asks for a review, then shows that the coach is reading the plan, and asks again until it has answered", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const busy = busyFor();
    const queued = { ...offlineReview, id: 9, status: "queued" as const, alone: null, asked_at: busy.since };
    let reads = 0;
    const api = openCoach({
      coach: () => {
        reads += 1;
        if (reads === 1) return coachWith({ runs: [] });
        if (reads < 4) return coachWith({ busy, runs: [queued] });
        return coachWith({ runs: [answeredReview({ id: 9 })] });
      },
      routes: { [`POST ${COACH}/review`]: queued },
    });
    const panel = await pressCoach();

    await userEvent.click(await within(panel).findByRole("button", { name: "Review the plan" }));

    expect(api.called(`POST /workspaces/${source.team.id}/plan/coach/review`)).toHaveLength(1);
    expect(await within(panel).findByRole("status")).toHaveTextContent("The coach is reading the plan…");
    await act(() => vi.advanceTimersByTimeAsync(QUEUED_POLL_MS * 3));
    expect(await within(panel).findByRole("heading", { name: /Another reading/ })).toBeInTheDocument();
    expect(within(panel).queryByRole("status")).not.toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(QUEUED_POLL_MS * 3));
    expect(reads).toBe(4); // answered, so it stops asking
    vi.useRealTimers();
  });

  it("shows a refused review's reason and keeps the panel as it was", async () => {
    openCoach({
      routes: {
        [`POST ${COACH}/review`]: reply(429, {
          detail: "The coach is rate limited on this plan; try again in a few minutes",
        }),
      },
    });
    const panel = await pressCoach();

    await userEvent.click(await within(panel).findByRole("button", { name: "Review again" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("The coach is rate limited on this plan"));
    expect(checks(panel)).toHaveLength(4);
  });

  it.each([
    [
      "error",
      "The model could not review the plan just now, so it has the checks alone; try again in a few minutes",
      "callout-danger",
    ],
    ["dropped", "The coach was paused before it could answer", "callout-warn"],
  ] as const)("says why a review ended %s in a complete sentence, its checks kept", async (status, sentence, tone) => {
    openCoach({ coach: coachWith({ runs: [{ ...offlineReview, status, alone: null, error: sentence }] }) });
    const panel = await pressCoach();

    const said = await within(panel).findByText(`${sentence}.`);
    expect(said.closest(".callout")).toHaveClass(tone);
    expect(checks(panel)).toHaveLength(4);
  });

  it("offers Try again on a failed review, which asks for another (regression: it read as a neutral notice)", async () => {
    const failed = { ...offlineReview, status: "error" as const, alone: null, error: "The model could not review it" };
    const api = openCoach({
      coach: coachWith({ model_available: true, runs: [failed] }),
      routes: { [`POST ${COACH}/review`]: { ...failed, id: 2, status: "queued" } },
    });
    const panel = await pressCoach();

    const said = await within(panel).findByText("The model could not review it.");
    await userEvent.click(within(said.closest<HTMLElement>(".callout")!).getByRole("button", { name: "Try again" }));

    expect(api.called(`POST /workspaces/${source.team.id}/plan/coach/review`)).toHaveLength(1);
  });

  it("says when the person has used their allowance for the hour, and when it comes back", async () => {
    const allowance = { per_hour: 10, used_hour: 10, per_day: 50, used_day: 10 };
    openCoach({
      coach: coachWith({
        model_available: true,
        allowance,
        runs: [{ ...offlineReview, status: "limited", alone: "hour" }],
      }),
    });
    const panel = await pressCoach();

    expect(
      await within(panel).findByText(
        "You have used your model allowance for this hour, so this review has the checks alone. It comes back within the hour: review again then.",
      ),
    ).toBeInTheDocument();
  });

  it("says where to change back from the question bank, while the person still has it", async () => {
    openCoach({ coach: coachWith({ source: "bank", runs: [{ ...offlineReview, alone: "bank" }] }) });
    const panel = await pressCoach();

    expect(
      await within(panel).findByText(
        "You chose the question bank for your coach, so this review has the checks alone. To change it back, choose Model under “Coach answers from” on any investigation, then review again.",
      ),
    ).toBeInTheDocument();
  });
});

describe("what can't be asked now", () => {
  it("says only that the coach is paused, by whom and who resumes it, and disables both (regression: it also said no model was available)", async () => {
    openCoach({ coach: coachWith({ paused: true }) });
    const panel = await pressCoach();

    const paused =
      "The coach is paused by the Fusion cell. It reviews and answers again once the Fusion cell resumes it."; // the organization's label
    const review = await within(panel).findByRole("button", { name: "Review again" });
    expect(review).toBeDisabled();
    expect(review).toHaveAccessibleDescription(paused);
    expect(within(panel).getByText(paused).closest(".callout")).toHaveClass("callout-warn");
    expect(panel).not.toHaveTextContent("No model");
    expect(within(panel).queryByRole("textbox", { name: "Your question for the coach" })).not.toBeInTheDocument();
    expect(panel).toHaveTextContent("You can ask again once the Fusion cell resumes the coach.");
  });

  it("holds both while the coach is still answering the person's question, naming where it was asked", async () => {
    openCoach({ coach: coachWith({ model_available: true, busy: { ...busyFor(), investigation_id: "inv_1" } }) });
    const panel = await pressCoach();

    const review = await within(panel).findByRole("button", { name: "Review again" });
    expect(review).toHaveAccessibleDescription("The coach is still answering your question on a board.");
    expect(within(panel).getByRole("button", { name: "Ask" })).toBeDisabled();
    expect(within(panel).getByRole("textbox", { name: "Your question for the coach" })).toBeEnabled(); // to write the next
  });
});

describe("acting on a check", () => {
  const withChecks = (...found: PlanCoachCheck[]) => coachWith({ runs: [{ ...offlineReview, checks: found }] });

  it("opens the hypothesis dialog under the tactic, as a suggestion for someone who doesn't decide", async () => {
    openCoach();
    const panel = await pressCoach();

    await userEvent.click(
      within(nth(await waitFor(() => checks(panel)), 0)).getByRole("button", { name: "Suggest a hypothesis" }),
    );

    const dialog = await screen.findByRole("dialog", { name: "Suggest a hypothesis" });
    expect(within(dialog).getByRole("combobox", { name: /Tactic/ })).toHaveDisplayValue(/Execution/);
  });

  it("turns an untested assumption into a question, for someone who decides", async () => {
    openCoach({ me: decider, list: managementList });
    const panel = await pressCoach();

    await userEvent.click(
      within(nth(await waitFor(() => checks(panel)), 2)).getByRole("button", { name: "Turn into a question" }),
    );

    const dialog = await screen.findByRole("dialog", { name: /question/ });
    expect(dialog).toHaveTextContent("It tests the assumption: The backups were not touched.");
  });

  it("opens the question dialog under a hypothesis with no question", async () => {
    const h = nth(teamList.hypotheses, 2); // still being tested
    openCoach({
      coach: withChecks({ kind: "hypothesis_no_question", hypothesis_id: h.id, text: h.text, tactic: h.tactic }),
      list: { ...teamList, questions: teamList.questions.filter((q) => q.hypothesis_id !== h.id) },
    });
    const panel = await pressCoach();

    await userEvent.click(await within(panel).findByRole("button", { name: "Suggest a question" }));

    const dialog = await screen.findByRole("dialog", { name: "Suggest a question" });
    expect(within(dialog).getByRole("radio", { name: new RegExp(h.text.slice(0, 30)) })).toBeChecked();
  });

  it("opens the hypothesis dialog supporting a requirement nothing works toward", async () => {
    const r = nth(requirements.requirements, 1);
    const hypotheses = teamList.hypotheses.map((h) => ({
      ...h,
      requirement_ids: h.requirement_ids.filter((id) => id !== r.id),
    }));
    openCoach({
      coach: withChecks({ kind: "requirement_unsupported", requirement_id: r.id, position: 1, text: r.text }),
      list: { ...teamList, hypotheses, questions: teamList.questions.filter((q) => q.requirement?.id !== r.id) },
    });
    const panel = await pressCoach();

    expect(
      await within(panel).findByText(`Nothing on the plan works toward requirement 2, “${r.text}”`),
    ).toBeInTheDocument();
    await userEvent.click(within(panel).getByRole("button", { name: "Suggest a hypothesis" }));

    const dialog = await screen.findByRole("dialog", { name: "Suggest a hypothesis" });
    expect(within(dialog).getByRole("checkbox", { name: new RegExp(r.text.slice(0, 30)) })).toBeChecked();
  });

  it("says why there is nothing to do once what a check is about has left the plan", async () => {
    openCoach({
      coach: withChecks(
        { kind: "assumption_untested", known_id: "pkn_gone", text: "Gone since" },
        { kind: "hypothesis_no_question", hypothesis_id: "phy_gone", text: "Gone too", tactic: "impact" },
      ),
    });
    const panel = await pressCoach();

    const items = await waitFor(() => checks(panel));
    expect(items.map((i) => within(i).queryByRole("button"))).toEqual([null, null]);
    expect(nth(items, 0)).toHaveTextContent("It has left the plan.");
  });
});
