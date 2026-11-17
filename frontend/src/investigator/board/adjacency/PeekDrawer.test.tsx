import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { latestToast, mockApi, nth, reply } from "../../../test/render";
import { PeekDrawer } from "./PeekDrawer";
import { closedPerms, readerPerms, renderInBoard } from "../boardTestKit";
import peek from "../../../test/fixtures/api/investigation-peek.json";
import events from "../../../test/fixtures/api/investigation-events.json";
import ttpRows from "../../../test/fixtures/api/investigation-ttp-reports.json";
import ttpReport from "../../../test/fixtures/api/ttp-report.json";

const other = { id: peek.investigation.id, number: peek.investigation.number, title: peek.investigation.title };
const theirEvent = events.find((e) => e.source && !e.frozen_by)!;
const citedEvent = nth(ttpReport.events, 0);
const theirReport = nth(ttpRows, 0);
const busy = {
  ...peek,
  linked: "related",
  events: [theirEvent, citedEvent],
  ttp_reports: [theirReport],
  cards: [{ ...nth(peek.cards, 0), body: "x".repeat(700), evidence_id: null }],
};
const draft = { ...ttpReport, editable: true };
const sharedSystem = nth(peek.shared_systems, 0);

function routes(answer: unknown = peek, extra: Record<string, unknown> = {}) {
  return mockApi({ "GET /investigations/:id/adjacent/:other/peek": answer, "GET /ttp-reports/:id": draft, ...extra });
}

function renderPeek(o: Parameters<typeof renderInBoard>[1] = {}) {
  const onClose = vi.fn();
  return { ...renderInBoard(<PeekDrawer otherId={other.id} stacked={false} onClose={onClose} />, o), onClose };
}

async function loaded() {
  return screen.findByText(`#${other.number} ${other.title}`);
}

function section(label: RegExp): HTMLElement {
  return screen.getByText(label).closest("section")!;
}

describe("Peek: the drawer", () => {
  it("shows a spinner while the other board loads, and takes the focus", () => {
    routes();
    renderPeek();

    expect(screen.getByText("Loading…")).toBeInTheDocument();
    expect(screen.getByText("Peek")).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Peek at an adjacent board" })).toHaveFocus();
  });

  it("shows a load error, and Try again loads the board", async () => {
    routes(reply(500, { detail: "Database is down" }));
    renderPeek();
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load that board");
    routes();

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await loaded()).toBeInTheDocument();
  });

  it("says a board that is gone (merged away or deleted) is not available, not a load error", async () => {
    routes(reply(404, { detail: "Investigation not found" }));
    renderPeek();

    expect(await screen.findByText("Not available")).toBeInTheDocument();
    expect(screen.queryByTestId("load-error")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Hop" })).not.toBeInTheDocument();
  });

  it("hops to the other board from its head, closing the drawer first", async () => {
    routes();
    const { ctx, onClose } = renderPeek();
    await loaded();

    await userEvent.click(screen.getByRole("button", { name: "Hop" }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(ctx.adjacency.hop).toHaveBeenCalledWith(other);
  });

  it.each([
    ["Escape", () => fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })],
    ["the close button", () => fireEvent.click(screen.getByRole("button", { name: "Close" }))],
  ])("closes with %s", async (_how, close) => {
    routes();
    const { onClose } = renderPeek();
    await loaded();

    close();

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("Peek: the overlap", () => {
  it("shows the shared values, and Link and Consolidate for the team", async () => {
    routes();
    const { ctx } = renderPeek();
    await loaded();
    const shared = section(/^Shared$/);

    expect(within(shared).getByRole("button", { name: sharedSystem.label })).toBeInTheDocument();
    await userEvent.click(within(shared).getByRole("button", { name: "Link" }));
    await userEvent.click(within(shared).getByRole("button", { name: "Consolidate…" }));

    expect(ctx.adjacency.link).toHaveBeenCalledWith(other.id);
    expect(ctx.adjacency.consolidate).toHaveBeenCalledWith(other);
  });

  it("links once when Link is clicked twice (regression: each click posted a link)", async () => {
    routes();
    const link = vi.fn(() => new Promise<void>(() => undefined));
    renderPeek({ adjacency: { hop: vi.fn(), peek: vi.fn(), link, consolidate: vi.fn() } });
    await loaded();
    const button = within(section(/^Shared$/)).getByRole("button", { name: "Link" });

    fireEvent.click(button);
    fireEvent.click(button);

    expect(link).toHaveBeenCalledTimes(1);
    expect(button).toBeDisabled();
  });

  it("says the boards are linked instead of offering Link", async () => {
    routes(busy);
    renderPeek();
    await loaded();

    expect(within(section(/^Shared$/)).getByText("linked: related")).toBeInTheDocument();
    expect(within(section(/^Shared$/)).queryByRole("button", { name: "Link" })).not.toBeInTheDocument();
  });

  it("offers a reader outside the team and the Intel cell neither Link nor Consolidate", async () => {
    routes();
    renderPeek({ perms: readerPerms({ intel: false }) });
    await loaded();

    expect(within(section(/^Shared$/)).queryByRole("button", { name: "Link" })).not.toBeInTheDocument();
    expect(within(section(/^Shared$/)).queryByRole("button", { name: "Consolidate…" })).not.toBeInTheDocument();
  });

  it("says None for each empty part", async () => {
    routes({ ...peek, cards: [] });
    renderPeek();
    await loaded();

    expect(screen.getAllByText("None.")).toHaveLength(3);
  });

  it("shows their cards, cut to 600 characters", async () => {
    routes(busy);
    renderPeek();
    await loaded();

    expect(screen.getByText("x".repeat(600))).toBeInTheDocument();
  });

  it("marks a card that is evidence", async () => {
    routes();
    renderPeek();
    await loaded();

    expect(within(section(/^Their cards/)).getByText(/· evidence$/)).toBeInTheDocument();
  });

  it("hops to the other board with one of its reports open", async () => {
    routes(busy);
    const { ctx, onClose } = renderPeek();
    await loaded();

    await userEvent.click(within(section(/^Their TTP reports/)).getByTitle("Hop to that board with the report open"));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(ctx.adjacency.hop).toHaveBeenCalledWith(other, theirReport.id);
  });
});

describe("Peek: citing their events in a TTP draft", () => {
  it("suggests opening a draft when none is open", async () => {
    routes(busy);
    renderPeek();
    await loaded();

    expect(screen.getByText("Open one of your draft TTP reports to cite these events in it.")).toBeInTheDocument();
  });

  it("adds one of their events to the open draft, and refreshes the board", async () => {
    const api = routes(busy, { "POST /ttp-reports/:id/events": {} });
    const { ctx } = renderPeek({ ttpId: draft.id });
    await loaded();

    await userEvent.click(await screen.findByRole("button", { name: `Add to TTP draft ${draft.key}` }));

    await waitFor(() => expect(latestToast()).toHaveTextContent(`Added to ${draft.key}`));
    expect(api.called(`POST /ttp-reports/${draft.id}/events`).map((c) => c.body)).toEqual([{ id: theirEvent.id }]);
    expect(ctx.changed).toHaveBeenCalled();
  });

  it("adds the event once when its button is clicked again before the board reloads (regression: each click cited it)", async () => {
    const api = routes(busy, { "POST /ttp-reports/:id/events": {} });
    const changed = vi.fn(() => new Promise<void>(() => undefined));
    renderPeek({ ttpId: draft.id, changed });
    await loaded();
    const add = await screen.findByRole("button", { name: `Add to TTP draft ${draft.key}` });

    fireEvent.click(add);
    fireEvent.click(add);
    await waitFor(() => expect(changed).toHaveBeenCalled());
    fireEvent.click(add);

    expect(api.called(`POST /ttp-reports/${draft.id}/events`)).toHaveLength(1);
    expect(add).toBeDisabled();
  });

  it("doesn't ask for a draft to be opened when the open one failed to load", async () => {
    const api = routes(busy, { "GET /ttp-reports/:id": reply(500, { detail: "Database unavailable" }) });
    renderPeek({ ttpId: draft.id });
    await loaded();

    await waitFor(() => expect(api.called(`GET /ttp-reports/${draft.id}`).length).toBeGreaterThan(0));
    await waitFor(() => expect(screen.queryByText(/Open one of your draft TTP reports/)).not.toBeInTheDocument());
    expect(screen.queryByRole("button", { name: `Add to TTP draft ${draft.key}` })).not.toBeInTheDocument();
  });

  it("marks an event the draft already cites", async () => {
    routes(busy);
    renderPeek({ ttpId: draft.id });
    await loaded();

    expect(await screen.findByText(`in ${draft.key}`)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: `Add to TTP draft ${draft.key}` })).toHaveLength(1);
  });

  it("toasts a refused citation", async () => {
    routes(busy, { "POST /ttp-reports/:id/events": reply(409, { detail: "The draft went to review" }) });
    const { ctx } = renderPeek({ ttpId: draft.id });
    await loaded();

    await userEvent.click(await screen.findByRole("button", { name: `Add to TTP draft ${draft.key}` }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("The draft went to review"));
    expect(ctx.changed).not.toHaveBeenCalled();
  });

  it("offers no citation on a closed board", async () => {
    const api = routes(busy);
    renderPeek({ ttpId: draft.id, perms: closedPerms() });
    await loaded();
    await screen.findByText("Open one of your draft TTP reports to cite these events in it.");

    expect(screen.queryByRole("button", { name: `Add to TTP draft ${draft.key}` })).not.toBeInTheDocument();
    expect(api.called(`GET /ttp-reports/${draft.id}`)).toHaveLength(1);
  });
});
