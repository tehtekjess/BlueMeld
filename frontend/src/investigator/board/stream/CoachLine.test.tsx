import { afterEach, describe, expect, it, vi } from "vitest";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { CoachStatus } from "@shared/types";
import { held } from "../../../test/held";
import { mockApi, reply, type ApiCall } from "../../../test/render";
import { coachBusy, qk, type CoachStatusRead } from "../../data";
import { CoachAsk } from "../modals/CoachAsk";
import { recordedBoard, renderInBoard } from "../boardTestKit";
import { CoachLine, allowanceText } from "./CoachLine";

const inv = recordedBoard.investigation;
const MINUTE_MS = 60_000;
/** A time `ms` from now (before it, when negative), as the server writes it. */
const fromNow = (ms: number): string => new Date(Date.now() + ms).toISOString();
const free: CoachStatus = {
  busy: null,
  model_available: true,
  source: "model",
  paused: false,
  allowance: { per_hour: 10, used_hour: 3, per_day: 50, used_day: 8 },
};
/** The coach answering the person's question on this board, asked a moment ago; it holds them for `ms`. */
function answeringFor(ms = 3 * MINUTE_MS): CoachStatus {
  return { ...free, busy: { investigation_id: inv.id, since: fromNow(0), until: fromNow(ms) } };
}
const answering = answeringFor();

afterEach(() => {
  vi.useRealTimers();
});

describe("allowanceText", () => {
  it.each([
    [
      { per_hour: 10, used_hour: 3, per_day: 50, used_day: 8 },
      "Model answers left: 7 of 10 this hour · 42 of 50 today",
    ],
    [{ per_hour: 0, used_hour: 3, per_day: 50, used_day: 8 }, "Model answers left: 42 of 50 today"],
    [{ per_hour: 2, used_hour: 5, per_day: 0, used_day: 5 }, "Model answers left: 0 of 2 this hour"],
    [{ per_hour: 0, used_hour: 1, per_day: 0, used_day: 1 }, "No limit on model answers"],
  ])("says what is left of %j", (allowance, text) => {
    expect(allowanceText(allowance)).toBe(text);
  });
});

describe("The coach line above the composer", () => {
  it("says what the coach answers from and what is left", async () => {
    mockApi({ "GET /me/coach": free });
    renderInBoard(<CoachLine invId={inv.id} />);

    expect(await screen.findByText("Model answers left: 7 of 10 this hour · 42 of 50 today")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Model" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tablist", { name: "Coach answers from" })).toBeInTheDocument();
  });

  it("switches the person's coach to the question bank", async () => {
    const api = mockApi({ "GET /me/coach": free, "PUT /me/coach": { ...free, source: "bank" } });
    renderInBoard(<CoachLine invId={inv.id} />);

    await userEvent.click(await screen.findByRole("tab", { name: "Question bank" }));

    await waitFor(() => expect(api.called("PUT /me/coach").map((c) => c.body)).toEqual([{ source: "bank" }]));
    expect(await screen.findByText("No model is asked")).toBeInTheDocument();
  });

  it("keeps the choice when a read of the old one answers after it (regression: the switch flipped back)", async () => {
    const late = held(free);
    let reads = 0;
    mockApi({
      "GET /me/coach": (call: ApiCall) => (reads++ ? late.handler(call) : free),
      "PUT /me/coach": { ...free, source: "bank" },
    });
    const { client } = renderInBoard(<CoachLine invId={inv.id} />);
    await screen.findByRole("tab", { name: "Model" });
    void client.refetchQueries({ queryKey: qk.coachStatus }); // a read starts, as one does every half minute
    await waitFor(() => expect(late.calls).toHaveLength(1));

    await userEvent.click(screen.getByRole("tab", { name: "Question bank" }));
    await screen.findByText("No model is asked");
    late.release(0);
    await act(() => new Promise((settle) => setTimeout(settle, 50)));

    expect(screen.getByText("No model is asked")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Question bank" })).toHaveAttribute("aria-selected", "true");
  });

  it("says the coach is answering, and on which board", async () => {
    mockApi({ "GET /me/coach": answering });
    renderInBoard(<CoachLine invId={inv.id} />);

    expect((await screen.findByText(/The coach is answering your question/)).closest(".coach-line")).toHaveTextContent(
      "The coach is answering your question… You can ask again once it has answered.",
    );
  });

  it("says when the question being answered is on another board", async () => {
    mockApi({ "GET /me/coach": { ...answering, busy: { ...answering.busy!, investigation_id: "inv_other" } } });
    renderInBoard(<CoachLine invId={inv.id} />);

    expect((await screen.findByText(/The coach is answering your question/)).closest(".coach-line")).toHaveTextContent(
      "answering your question on another board",
    );
  });

  it("says when the question being answered is about a team's plan", async () => {
    mockApi({ "GET /me/coach": { ...answering, busy: { ...answering.busy!, investigation_id: null } } });
    renderInBoard(<CoachLine invId={inv.id} />);

    expect((await screen.findByText(/The coach is answering your question/)).closest(".coach-line")).toHaveTextContent(
      "answering your question on a team's plan…",
    );
  });

  it("stops saying the coach is answering when its time is up, with no new read (regression: the line stayed)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mockApi({ "GET /me/coach": answeringFor(MINUTE_MS) });
    renderInBoard(<CoachLine invId={inv.id} />);
    await screen.findByText(/The coach is answering your question/);

    await act(() => vi.advanceTimersByTimeAsync(MINUTE_MS));

    expect(screen.queryByText(/The coach is answering your question/)).toBeNull();
    expect(screen.getByText("Model answers left: 7 of 10 this hour · 42 of 50 today")).toBeInTheDocument();
  });

  it("stops saying the coach is answering when its status can't be read again (regression: a failed read kept it)", async () => {
    let reads = 0;
    mockApi({ "GET /me/coach": () => (reads++ ? reply(503, { detail: "Unavailable" }) : answering) });
    const { client } = renderInBoard(<CoachLine invId={inv.id} />);
    await screen.findByText(/The coach is answering your question/);

    await act(() => client.refetchQueries({ queryKey: qk.coachStatus }));

    await waitFor(() => expect(screen.queryByText(/The coach is answering your question/)).toBeNull());
    expect(screen.getByText("Model answers left: 7 of 10 this hour · 42 of 50 today")).toBeInTheDocument();
  });

  it("offers no choice when no model may answer", async () => {
    mockApi({ "GET /me/coach": { ...free, model_available: false } });
    renderInBoard(<CoachLine invId={inv.id} />);

    expect(await screen.findByText("The coach answers from the question bank.")).toBeInTheDocument();
    expect(screen.queryByRole("tab")).toBeNull();
  });
});

describe("@coach while the coach is answering", () => {
  it("can't ask again until the coach has answered", async () => {
    mockApi({ "GET /me/coach": answering });
    renderInBoard(<CoachAsk invId={inv.id} mode="training" onClose={() => undefined} />);

    expect(
      await screen.findByText(
        "The coach is still answering your last question; you can ask again once it has answered.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ask" })).toBeDisabled();
  });

  it("lets the person ask again once the coach's time is up", async () => {
    mockApi({ "GET /me/coach": answeringFor(-1) });
    renderInBoard(<CoachAsk invId={inv.id} mode="training" onClose={() => undefined} />);

    expect(
      await screen.findByText("A model will answer. Model answers left: 7 of 10 this hour · 42 of 50 today."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ask" })).toBeEnabled();
  });

  it.each([
    [
      "this hour's",
      { per_hour: 10, used_hour: 10, per_day: 50, used_day: 10 },
      "The model allowance for this hour is used, so the question bank will answer.",
    ],
    [
      "today's",
      { per_hour: 0, used_hour: 50, per_day: 50, used_day: 50 },
      "The model allowance for today is used, so the question bank will answer.",
    ],
  ])("says the question bank will answer when %s model allowance is used", async (_, allowance, note) => {
    mockApi({ "GET /me/coach": { ...free, allowance } });
    renderInBoard(<CoachAsk invId={inv.id} mode="training" onClose={() => undefined} />);

    expect(await screen.findByText(note)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ask" })).toBeEnabled();
  });

  it("says a model will answer, and what is left", async () => {
    mockApi({ "GET /me/coach": free });
    renderInBoard(<CoachAsk invId={inv.id} mode="training" onClose={() => undefined} />);

    expect(
      await screen.findByText("A model will answer. Model answers left: 7 of 10 this hour · 42 of 50 today."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ask" })).toBeEnabled();
  });
});

describe("coachBusy", () => {
  const now = Date.parse("2026-11-14T09:00:00Z");
  const busy = { investigation_id: inv.id, since: "2026-11-14T08:59:00Z", until: "2026-11-14T09:02:00Z" };
  const read = (data: CoachStatus | undefined, status: CoachStatusRead["status"] = "success"): CoachStatusRead => ({
    data,
    status,
  });

  it.each([
    ["while the status says so, before its time is up", read({ ...free, busy }), true],
    ["not once its time is up", read({ ...free, busy: { ...busy, until: "2026-11-14T09:00:00Z" } }), false],
    ["not once the status can't be read", read({ ...free, busy }, "error"), false],
    ["not when the status says it is free", read(free), false],
    ["not before the status has loaded", read(undefined, "pending"), false],
  ])("is busy %s", (_, q, expected) => {
    expect(coachBusy(q, now)).toBe(expected);
  });
});
