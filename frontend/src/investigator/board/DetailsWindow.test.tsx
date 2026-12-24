import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderPage } from "../../test/render";
import { shareTabs, unshareTabs } from "../../test/tabs";
import events from "../../test/fixtures/api/investigation-events.json";
import ttpRows from "../../test/fixtures/api/investigation-ttp-reports.json";
import { me } from "./boardTestKit";
import { ANSWER_MS, DetailsWindow } from "./DetailsWindow";
import { openDetailsLink, type DetailsLink, type DetailsMessage } from "./page/detailsLink";
import { boardRoutes, giveLayout, inv } from "./page/pageTestKit";
import { mockApi } from "../../test/render";

const PAIR = "pair-1";
const URL = `/w/${inv.workspace_id}/i/${inv.id}/details?board=${PAIR}`;
const firstEvent = events[0]!;
const firstReport = ttpRows[0]!;

let board: DetailsLink | null = null;
let heard: DetailsMessage[];
let closed: ReturnType<typeof vi.fn>;
let replaced: ReturnType<typeof vi.fn>;
let api: ReturnType<typeof mockApi>;

/** Open the window; the board answers its hello with `tab` unless `answer` is false. */
function openWindow({ answer = true, tab = "summary" } = {}) {
  api = mockApi(boardRoutes());
  board = openDetailsLink(PAIR, (m) => {
    heard.push(m);
    if (m.t === "ready" && answer) board?.say({ t: "hello", tab: tab as "summary" });
  });
  renderPage(<DetailsWindow />, { me, path: "/w/:wsId/i/:invId/details", url: URL });
}

beforeEach(() => {
  giveLayout();
  shareTabs();
  heard = [];
  closed = vi.fn();
  replaced = vi.fn();
  vi.spyOn(window, "close").mockImplementation(closed);
  vi.stubGlobal("location", { href: window.location.href, replace: replaced });
});

afterEach(() => {
  board?.close();
  board = null;
  unshareTabs();
});

describe("The details window", () => {
  it("shows the board's details at the tab the board had open, under the board's name", async () => {
    openWindow({ tab: "events" });

    expect(await screen.findByRole("tab", { name: /^Events/, selected: true })).toBeInTheDocument();
    expect(screen.getByText(`#${inv.number} ${inv.title}`)).toBeInTheDocument();
    // set by an effect, which runs after the tab is drawn
    await waitFor(() => expect(document.title).toBe(`Details · #${inv.number} ${inv.title}`));
  });

  it("follows the tab the board shows, and tells the board the one picked here", async () => {
    openWindow();
    await screen.findByRole("tab", { name: "Summary", selected: true });

    act(() => board!.say({ t: "tab", tab: "systems" }));
    expect(await screen.findByRole("tab", { name: "Systems", selected: true })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: /^Evidence/ }));

    await waitFor(() => expect(heard).toContainEqual({ t: "tab", tab: "evidence" }));
  });

  it("ticks an event at once, and the board selects it", async () => {
    openWindow({ tab: "events" });
    const row = await screen.findByText(firstEvent.description_analyst, { exact: false });
    const tick = within(row.closest<HTMLElement>("[data-event-id]")!).getByRole("checkbox", {
      name: "Select for a TTP report",
    });

    fireEvent.click(tick);

    expect(tick).toBeChecked();
    await waitFor(() => expect(heard).toContainEqual({ t: "toggleEvent", id: firstEvent.id }));
  });

  it("shows what the board has selected", async () => {
    openWindow({ tab: "events" });
    await screen.findByText(firstEvent.description_analyst, { exact: false });

    act(() => board!.say({ t: "selection", sel: { events: [firstEvent.id], cards: [] } }));

    await waitFor(() =>
      expect(
        within(document.querySelector<HTMLElement>(`[data-event-id="${firstEvent.id}"]`)!).getByRole("checkbox", {
          name: "Select for a TTP report",
        }),
      ).toBeChecked(),
    );
  });

  it("opens a TTP report on the board, not here", async () => {
    openWindow({ tab: "ttp" });

    fireEvent.click(await screen.findByText(firstReport.title));

    await waitFor(() => expect(heard).toContainEqual({ t: "openTtp", id: firstReport.id }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("puts the details back on the board and closes", async () => {
    openWindow();

    fireEvent.click(await screen.findByRole("button", { name: "Put back on the board" }));

    await waitFor(() => expect(heard).toContainEqual({ t: "putBack" }));
    expect(closed).toHaveBeenCalled();
  });

  it("closes when the board says so, and shows another board's details when the board moves on", async () => {
    openWindow();
    await screen.findByRole("tab", { name: "Summary", selected: true });

    act(() => board!.say({ t: "go", path: "/app/w/ws_2/i/inv_2" }));
    act(() => board!.say({ t: "close" }));

    await waitFor(() => expect(replaced).toHaveBeenCalledWith(`/app/w/ws_2/i/inv_2/details?board=${PAIR}`));
    expect(closed).toHaveBeenCalled();
  });

  it("says when the board it belongs to is gone", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      openWindow({ answer: false });

      await act(() => vi.advanceTimersByTimeAsync(ANSWER_MS + 1));

      expect(screen.getByText("The board these details belong to is no longer open")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Close this window" }));
      expect(closed).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("says nothing of this person's presence: the board does", async () => {
    openWindow();
    await screen.findByRole("tab", { name: "Summary", selected: true });

    expect(api.called(`POST /investigations/${inv.id}/presence`)).toEqual([]);
  });
});
