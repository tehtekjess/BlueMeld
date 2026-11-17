import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { latestToast, mockApi, nth, reply } from "../../../test/render";
import { EventsTab } from "./EventsTab";
import { closedPerms, readerPerms, recordedBoard, renderInBoard } from "../boardTestKit";
import recordedEvents from "../../../test/fixtures/api/investigation-events.json";
import evidence from "../../../test/fixtures/api/investigation-evidence.json";
import ttpReport from "../../../test/fixtures/api/ttp-report.json";
import type { BoardHeader, TimelineEvent } from "@shared/types";

const events = recordedEvents as unknown as TimelineEvent[];
const plain = events.find((e) => !e.frozen_by && e.kind !== "containment")!;
const second = events.filter((e) => !e.frozen_by && e.kind !== "containment")[1]!;
const frozen = events.find((e) => e.frozen_by)!;
const containment = events.find((e) => e.kind === "containment")!;
const draft = { ...ttpReport, editable: true };
const coachOn: BoardHeader = { ...recordedBoard, coach: { ...recordedBoard.coach, enabled: true, paused: false } };
const FROZEN_TITLE = "Frozen while a report that cites it is under review";

function routes(list: unknown = events, extra: Record<string, unknown> = {}) {
  return mockApi({
    "GET /investigations/:id/events": list,
    "GET /investigations/:id/evidence": evidence,
    "GET /ttp-reports/:id": draft,
    ...extra,
  });
}

function renderTab(o: Parameters<typeof renderInBoard>[1] = {}) {
  const onSuggest = vi.fn();
  return { ...renderInBoard(<EventsTab onSuggest={onSuggest} />, o), onSuggest };
}

async function findRow(e: TimelineEvent): Promise<HTMLElement> {
  return (await screen.findByText(e.description_analyst)).closest("li") as HTMLElement;
}

describe("Events tab: the timeline", () => {
  it("shows a spinner while the events load", () => {
    routes();
    renderTab();

    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("shows a load error, and Try again loads the events", async () => {
    routes(reply(500, { detail: "Database is down" }));
    renderTab();
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load the events");
    expect(screen.queryByText("No events yet")).not.toBeInTheDocument();
    routes();

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await findRow(plain)).toBeInTheDocument();
  });

  it("says what events are and where they come from when there are none", async () => {
    routes([]);
    renderTab();

    const empty = (await screen.findByText("No events yet")).closest<HTMLElement>(".empty")!;
    expect(empty).toHaveTextContent("Event: one thing that happened at a known time");
    expect(empty).toHaveTextContent("Make events turns a card's timestamped lines into events");
    expect(within(empty).getByRole("button", { name: "Event" })).toHaveClass("term");
    expect(screen.queryByRole("checkbox", { name: "all" })).not.toBeInTheDocument();
  });

  it("offers Make events, which suggests events from a card, when there are none", async () => {
    routes([]);
    const { onSuggest } = renderTab();

    await userEvent.click(await screen.findByRole("button", { name: "Make events" }));

    expect(onSuggest).toHaveBeenCalledTimes(1);
  });

  it("offers Add an event, which opens the event form, when there are none", async () => {
    routes([]);
    const { ctx } = renderTab();

    await userEvent.click(await screen.findByRole("button", { name: "Add an event E" }));

    expect(ctx.openEvent).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["on a closed board", closedPerms()],
    ["to a reader outside the team", readerPerms()],
  ])("offers no way to make events %s", async (_who, perms) => {
    routes([]);
    renderTab({ perms });

    await screen.findByText("No events yet");

    expect(screen.queryByRole("button", { name: "Make events" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Add an event/ })).not.toBeInTheDocument();
  });

  it("lists every event", async () => {
    routes();
    renderTab();

    await findRow(plain);

    expect(screen.getAllByRole("checkbox", { name: "Select for a TTP report" })).toHaveLength(events.length);
  });

  it("flags an event that has endpoints but no text for Management", async () => {
    const bare = { ...plain, description_management: "" };
    routes([bare]);
    renderTab();

    expect(within(await findRow(bare)).getByText("no management text")).toBeInTheDocument();
  });

  it("shows the event's evidence by number, and a click shows the card it came from", async () => {
    routes([plain]);
    const { ctx } = renderTab();
    const n = evidence.findIndex((x) => x.id === nth(plain.evidence_ids, 0)) + 1;

    await userEvent.click(within(await findRow(plain)).getByRole("button", { name: `E${n}` }));

    expect(ctx.focusCard).toHaveBeenCalledWith(evidence[n - 1]!.card_id);
  });

  it("marks evidence the board no longer lists as E?", async () => {
    const orphan = { ...plain, evidence_ids: ["ev_gone"] };
    routes([orphan], { "GET /investigations/:id/evidence": [] });
    const { ctx } = renderTab();

    await userEvent.click(within(await findRow(orphan)).getByRole("button", { name: "E?" }));

    expect(ctx.focusCard).not.toHaveBeenCalled();
  });
});

describe("Events tab: a refetch that fails", () => {
  it("keeps the events on screen, not a load error (regression W2-FA-4)", async () => {
    let down = false;
    routes(() => (down ? reply(502, { detail: "Bad gateway" }) : events));
    const { client } = renderTab();
    await findRow(plain);

    down = true;
    await act(() => client.invalidateQueries({ queryKey: ["events"] }));
    await act(() => new Promise((r) => setTimeout(r, 0))); // the failed refetch reaches the screen

    expect(client.getQueryState(["events", recordedBoard.investigation.id])?.status).toBe("error");
    expect(screen.getByText(plain.description_analyst)).toBeInTheDocument();
    expect(screen.queryByText("Could not load the events")).not.toBeInTheDocument();
  });
});

describe("Events tab: the toolbar", () => {
  it("opens a blank event form", async () => {
    routes();
    const { ctx } = renderTab();

    await userEvent.click(screen.getByRole("button", { name: /^Event/ }));

    expect(ctx.openEvent).toHaveBeenCalledWith();
  });

  it("asks for events to be suggested from a card", async () => {
    routes();
    const { onSuggest } = renderTab();

    await userEvent.click(screen.getByRole("button", { name: "Suggest events" }));

    expect(onSuggest).toHaveBeenCalledTimes(1);
  });

  it("selects one event for a TTP report", async () => {
    routes([plain]);
    const { ctx } = renderTab();

    await userEvent.click(within(await findRow(plain)).getByRole("checkbox", { name: "Select for a TTP report" }));

    expect(ctx.toggleEvent).toHaveBeenCalledWith(plain.id);
  });

  it("selects all: the events not yet picked", async () => {
    routes([plain, second]);
    const { ctx } = renderTab({ selection: { events: [plain.id], cards: [] } });

    await userEvent.click(await screen.findByRole("checkbox", { name: "all" }));

    expect(ctx.toggleEvent).toHaveBeenCalledTimes(1);
    expect(ctx.toggleEvent).toHaveBeenCalledWith(second.id);
  });

  it("unselects all when every event is picked", async () => {
    routes([plain, second]);
    const { ctx } = renderTab({ selection: { events: [plain.id, second.id], cards: [] } });
    const all = await screen.findByRole("checkbox", { name: "all" });
    expect(all).toBeChecked();

    await userEvent.click(all);

    expect(vi.mocked(ctx.toggleEvent).mock.calls).toEqual([[plain.id], [second.id]]);
  });

  it("reports the picked events as a TTP", async () => {
    routes();
    const { ctx } = renderTab({ selection: { events: [plain.id, second.id], cards: [] } });

    await userEvent.click(await screen.findByRole("button", { name: /^Report 2 as TTP/ }));

    expect(ctx.reportAsTtp).toHaveBeenCalledTimes(1);
  });

  it("offers no Report as TTP to someone who may not report", async () => {
    routes();
    renderTab({
      selection: { events: [plain.id], cards: [] },
      perms: { ...recordedBoard.permissions, can_report_ttp: false },
    });

    await findRow(plain);

    expect(screen.queryByRole("button", { name: /^Report 1 as TTP/ })).not.toBeInTheDocument();
  });

  it("is read-only on a closed board: no new event, selection, edit or delete", async () => {
    routes();
    renderTab({ perms: closedPerms() });

    const row = await findRow(plain);

    expect(screen.queryByRole("button", { name: /^Event/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Suggest events" })).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
  });
});

describe("Events tab: one event's actions", () => {
  it("opens the event form on the event", async () => {
    routes();
    const { ctx } = renderTab();

    await userEvent.click(within(await findRow(plain)).getByRole("button", { name: "Edit" }));

    expect(ctx.openEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        id: plain.id,
        kind: plain.kind,
        occurred_at: plain.occurred_at,
        description_analyst: plain.description_analyst,
        evidence_ids: plain.evidence_ids,
      }),
    );
  });

  it("deletes the event once confirmed, and refreshes the board", async () => {
    const api = routes(events, { "DELETE /events/:id": {} });
    const { ctx } = renderTab();
    await userEvent.click(within(await findRow(plain)).getByRole("button", { name: "Delete" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Delete this event?")).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.called(`DELETE /events/${plain.id}`)).toHaveLength(1);
    expect(ctx.changed).toHaveBeenCalled();
  });

  it("keeps a refused delete in its dialog with the reason", async () => {
    routes(events, {
      "DELETE /events/:id": reply(409, { detail: "The event is cited by a report under review" }),
    });
    const { ctx } = renderTab();
    await userEvent.click(within(await findRow(plain)).getByRole("button", { name: "Delete" }));
    const dialog = screen.getByRole("dialog");

    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("The event is cited by a report under review");
    expect(ctx.changed).not.toHaveBeenCalled();
  });

  it("deletes nothing when the delete is cancelled", async () => {
    const api = routes(events, { "DELETE /events/:id": {} });
    renderTab();
    await userEvent.click(within(await findRow(plain)).getByRole("button", { name: "Delete" }));

    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.called(`DELETE /events/${plain.id}`)).toEqual([]);
  });

  it("freezes Edit and Delete while a report under review cites the event, and links to that report", async () => {
    routes();
    const { ctx } = renderTab({ board: coachOn });
    const row = await findRow(frozen);

    const locked = within(row).getAllByTitle(FROZEN_TITLE);

    expect(locked.map((x) => (x as HTMLButtonElement).disabled)).toEqual([true, true]);
    expect(within(row).queryByRole("button", { name: /Rewrite/ })).not.toBeInTheDocument();
    await userEvent.click(within(row).getByRole("button", { name: /cited by a report in review/ }));
    expect(ctx.openTtp).toHaveBeenCalledWith(frozen.frozen_by);
  });

  it("offers no edit of a containment event (it comes from an executed action request)", async () => {
    routes();
    renderTab();

    const row = (await screen.findAllByText(containment.description_analyst))[0]!.closest("li") as HTMLElement;

    expect(within(row).queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
  });

  it("asks the coach to rewrite an event for Management", async () => {
    const api = routes(events, { "POST /investigations/:id/coach/rewrite": {} });
    renderTab({ board: coachOn });

    await userEvent.click(within(await findRow(plain)).getByRole("button", { name: /Rewrite/ }));

    await waitFor(() =>
      expect(latestToast()).toHaveTextContent(
        "The coach is drafting a management description; it will appear as a card",
      ),
    );
    expect(
      api.called(`POST /investigations/${recordedBoard.investigation.id}/coach/rewrite`).map((c) => c.body),
    ).toEqual([{ target: "event", event_id: plain.id }]);
  });

  it("asks the coach once on a double click (regression: each click queued another draft)", async () => {
    const api = routes(events, { "POST /investigations/:id/coach/rewrite": () => new Promise(() => undefined) });
    renderTab({ board: coachOn });

    await userEvent.dblClick(within(await findRow(plain)).getByRole("button", { name: /Rewrite/ }));

    expect(api.called(`POST /investigations/${recordedBoard.investigation.id}/coach/rewrite`)).toHaveLength(1);
  });

  it("toasts the coach's refusal to rewrite", async () => {
    routes(events, {
      "POST /investigations/:id/coach/rewrite": reply(429, { detail: "The coach is busy; try again" }),
    });
    renderTab({ board: coachOn });

    await userEvent.click(within(await findRow(plain)).getByRole("button", { name: /Rewrite/ }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("The coach is busy; try again"));
  });

  it("offers no Rewrite while the coach is off", async () => {
    routes();
    renderTab();

    expect(within(await findRow(plain)).queryByRole("button", { name: /Rewrite/ })).not.toBeInTheDocument();
  });
});

describe("Events tab: with a TTP draft open", () => {
  it("offers to add the events the draft does not cite yet", async () => {
    routes();
    renderTab({ ttpId: draft.id });

    expect(
      await within(await findRow(plain)).findByRole("button", { name: `Add to ${draft.key}` }),
    ).toBeInTheDocument();
    const cited = await findRow(events.find((e) => e.id === nth(draft.events, 0).id)!);
    expect(within(cited).queryByRole("button", { name: `Add to ${draft.key}` })).not.toBeInTheDocument();
  });

  it("adds an event to the draft and refreshes the board", async () => {
    const api = routes(events, { "POST /ttp-reports/:id/events": {} });
    const { ctx } = renderTab({ ttpId: draft.id });

    await userEvent.click(await within(await findRow(plain)).findByRole("button", { name: `Add to ${draft.key}` }));

    await waitFor(() => expect(latestToast()).toHaveTextContent(`Added to ${draft.key}`));
    expect(api.called(`POST /ttp-reports/${draft.id}/events`).map((c) => c.body)).toEqual([{ id: plain.id }]);
    expect(ctx.changed).toHaveBeenCalled();
  });

  it("adds the event once when Add is clicked again before the board reloads (regression: each click cited it)", async () => {
    const api = routes(events, { "POST /ttp-reports/:id/events": {} });
    const changed = vi.fn(() => new Promise<void>(() => undefined));
    renderTab({ ttpId: draft.id, changed });
    const add = await within(await findRow(plain)).findByRole("button", { name: `Add to ${draft.key}` });

    fireEvent.click(add);
    fireEvent.click(add);
    await waitFor(() => expect(changed).toHaveBeenCalled());
    fireEvent.click(add);

    expect(api.called(`POST /ttp-reports/${draft.id}/events`)).toHaveLength(1);
    expect(add).toBeDisabled();
  });

  it("toasts a refused add", async () => {
    routes(events, { "POST /ttp-reports/:id/events": reply(409, { detail: "The report is under review" }) });
    const { ctx } = renderTab({ ttpId: draft.id });

    await userEvent.click(await within(await findRow(plain)).findByRole("button", { name: `Add to ${draft.key}` }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("The report is under review"));
    expect(ctx.changed).not.toHaveBeenCalled();
  });

  it("offers no add when the open report is not editable", async () => {
    const api = routes(events, { "GET /ttp-reports/:id": ttpReport });
    renderTab({ ttpId: ttpReport.id });

    await waitFor(() => expect(api.called(`GET /ttp-reports/${ttpReport.id}`)).toHaveLength(1));
    await findRow(plain);

    expect(screen.queryByRole("button", { name: `Add to ${ttpReport.key}` })).not.toBeInTheDocument();
  });

  it.each([
    ["on a closed board", closedPerms()],
    ["to a reader outside the team", readerPerms()],
  ])(
    "offers no add %s, where the draft can't change (regression: Add to was offered and refused)",
    async (_c, perms) => {
      const api = routes();
      renderTab({ ttpId: draft.id, perms });

      await waitFor(() => expect(api.called(`GET /ttp-reports/${draft.id}`)).toHaveLength(1));
      await findRow(plain);

      expect(screen.queryByRole("button", { name: `Add to ${draft.key}` })).not.toBeInTheDocument();
    },
  );
});
