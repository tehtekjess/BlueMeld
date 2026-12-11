// When the coach's panel reads the coach again (SPEC 5): every 2 seconds while the coach is answering the person (on
// this plan or a board), until the time it holds them is up, and not once a read has failed.
import { act, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlanCoach } from "@shared/types";
import { reply } from "../../test/render";
import { QUEUED_POLL_MS } from "./coachData";
import { askRun, busyFor, coachWith, offlineReview, openCoach, pressCoach } from "./coachTestKit";

const ASKING = { model_available: true, source: "model" as const };

/** A coach that answers each read in turn, the last answer for every read after; and how many reads there were. */
function readsOf(...answers: unknown[]): { coach: () => unknown; count: () => number } {
  let reads = 0;
  return {
    coach: () => {
      reads += 1;
      return answers[Math.min(reads, answers.length) - 1];
    },
    count: () => reads,
  };
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the coach's panel asks again", () => {
  it("while the coach answers the person's question on a board, then offers the review (regression: it never asked again)", async () => {
    const onBoard = coachWith({ ...ASKING, busy: { ...busyFor(), investigation_id: "inv_1" } });
    const reads = readsOf(onBoard, onBoard, coachWith(ASKING));
    openCoach({ coach: reads.coach });
    const panel = await pressCoach();
    const review = await within(panel).findByRole("button", { name: "Review again" });
    expect(review).toBeDisabled();

    await act(() => vi.advanceTimersByTimeAsync(QUEUED_POLL_MS * 2));

    await waitFor(() => expect(review).toBeEnabled());
    expect(reads.count()).toBe(3);
  });

  it("not for a run queued past the time the coach holds the person, which reads as unanswered (regression: it asked for up to a day)", async () => {
    const stale = { ...offlineReview, status: "queued" as const, alone: null };
    const reads = readsOf(coachWith({ ...ASKING, runs: [stale] }));
    openCoach({ coach: reads.coach });
    const panel = await pressCoach();

    const said = await within(panel).findByText(
      "The coach didn't answer in time, so this review has the checks alone.",
    );
    await act(() => vi.advanceTimersByTimeAsync(QUEUED_POLL_MS * 5));

    expect(reads.count()).toBe(1);
    expect(within(said.closest<HTMLElement>(".callout")!).getByRole("button", { name: "Try again" })).toBeEnabled();
  });

  it("not once a read has failed, and says so, with Check again (regression: it went on after a failed read)", async () => {
    const busy = busyFor();
    const asked = askRun("Which first?", { status: "queued", answer: null, asked_at: busy.since });
    const answering: PlanCoach = coachWith({ ...ASKING, busy, runs: [asked] });
    const reads = readsOf(answering, reply(500, { detail: "The server is busy" }), answering);
    openCoach({ coach: reads.coach });
    const panel = await pressCoach();
    expect(await within(panel).findByText("The coach is answering…")).toBeInTheDocument();

    await act(() => vi.advanceTimersByTimeAsync(QUEUED_POLL_MS));
    const said = await within(panel).findByText("Could not check whether the coach has answered.");
    await act(() => vi.advanceTimersByTimeAsync(QUEUED_POLL_MS * 5));
    expect(reads.count()).toBe(2);

    await userEvent.click(within(said.closest<HTMLElement>(".callout")!).getByRole("button", { name: "Check again" }));
    expect(await within(panel).findByText("The coach is answering…")).toBeInTheDocument();
    expect(reads.count()).toBe(3);
  });
});
