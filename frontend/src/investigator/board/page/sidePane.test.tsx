import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { latestToast } from "../../../test/render";
import { shareTabs, unshareTabs } from "../../../test/tabs";
import events from "../../../test/fixtures/api/investigation-events.json";
import { boardLoaded, giveLayout, inv, mockBoard, openBoard } from "./pageTestKit";
import { openDetailsLink, PAIR_PARAM, type DetailsLink, type DetailsMessage } from "./detailsLink";
import { closeDetached, FOLDED_KEY, WINDOW_CHECK_MS, WINDOW_NAME } from "./useSidePane";

const pane = () => screen.queryByRole("complementary", { name: "Investigation details" });
const strip = () => document.querySelector<HTMLElement>(".pane-strip");
const head = () => document.querySelector<HTMLElement>(".board-head")!;
const key = (k: string) => fireEvent.keyDown(window, { key: k });
const firstEvent = events[0]!;

async function open() {
  mockBoard();
  openBoard();
  await boardLoaded();
}

beforeEach(giveLayout);

describe("Side pane: folding it away", () => {
  it("folds into a strip of its tabs' names and counts, and opens again at the tab picked there", async () => {
    await open();

    fireEvent.click(screen.getByRole("button", { name: "Hide the details (0)" }));

    expect(pane()).toHaveClass("pane-strip");
    expect(within(strip()!).getByRole("tablist")).toHaveAttribute("aria-orientation", "vertical");
    await waitFor(() =>
      expect(within(strip()!).getByRole("tab", { name: `Events ${events.length}` })).toBeInTheDocument(),
    );
    expect(document.querySelector(".board-body")).toHaveAttribute("data-pane", "folded");
    expect(localStorage.getItem(FOLDED_KEY)).toBe("1");

    fireEvent.click(within(strip()!).getByRole("tab", { name: /^Events/ }));

    expect(pane()).toHaveClass("side-pane");
    expect(screen.getByRole("tab", { name: /^Events/, selected: true })).toBeInTheDocument();
    expect(localStorage.getItem(FOLDED_KEY)).toBe("0");
  });

  it("opens again from the strip's button, at the tab that was open", async () => {
    await open();
    fireEvent.click(screen.getByRole("tab", { name: /^Evidence/ }));
    fireEvent.click(screen.getByRole("button", { name: "Hide the details (0)" }));

    fireEvent.click(screen.getByRole("button", { name: "Show the details (0)" }));

    expect(screen.getByRole("tab", { name: /^Evidence/, selected: true })).toBeInTheDocument();
  });

  it("folds and opens with 0, and a tab's key opens it at that tab", async () => {
    await open();

    key("0");
    expect(strip()).toBeInTheDocument();
    key("0");
    expect(strip()).toBeNull();
    key("0");
    key("2");

    expect(screen.getByRole("tab", { name: /^Events/, selected: true })).toBeInTheDocument();
  });

  it("stays folded on the next board, as this browser left it", async () => {
    localStorage.setItem(FOLDED_KEY, "1");

    await open();

    expect(strip()).toBeInTheDocument();
  });
});

describe("Side pane: in a window of its own", () => {
  let opened: ReturnType<typeof vi.fn>;
  let win: { focus: ReturnType<typeof vi.fn>; closed: boolean };
  /** The window's side, as the test plays it. */
  let other: DetailsLink | null = null;
  let heard: DetailsMessage[];

  beforeEach(() => {
    shareTabs();
    win = { focus: vi.fn(), closed: false };
    opened = vi.fn(() => win);
    vi.stubGlobal("open", opened);
    heard = [];
  });

  afterEach(() => {
    other?.close();
    other = null;
    closeDetached();
    unshareTabs();
  });

  /** Detach from the ⋯ menu, or from the strip of a folded pane, and answer as the window that loads does. */
  async function detach(from: "menu" | "strip" = "menu"): Promise<string> {
    await open();
    const detachHere = { name: "Open the details in their own window" };
    if (from === "strip") fireEvent.click(within(strip()!).getByRole("button", detachHere));
    else {
      fireEvent.click(within(head()).getByRole("button", { name: "More" }));
      fireEvent.click(screen.getByRole("button", detachHere));
    }
    const [url, name] = opened.mock.calls[0] as [string, string];
    expect(name).toBe(WINDOW_NAME);
    expect(url).toContain(`/app/w/${inv.workspace_id}/i/${inv.id}/details?${PAIR_PARAM}=`);
    const pair = decodeURIComponent(url.split(`${PAIR_PARAM}=`)[1]!);
    other = openDetailsLink(pair, (m) => heard.push(m));
    other.say({ t: "ready" });
    await waitFor(() => expect(heard).toContainEqual({ t: "hello", tab: "summary" }));
    return pair;
  }

  it("leaves a strip on the board that says where the details are", async () => {
    await detach();

    expect(strip()).toHaveClass("detached");
    expect(within(strip()!).getByText("Detached")).toBeInTheDocument();
    expect(document.querySelector(".board-body")).toHaveAttribute("data-pane", "window");
    expect(screen.queryByRole("button", { name: "Open the details in their own window" })).toBeNull();
  });

  it("shows a tab picked on the board in the window, and brings the window forward", async () => {
    await detach();

    fireEvent.click(within(strip()!).getByRole("tab", { name: /^Evidence/ }));

    await waitFor(() => expect(heard).toContainEqual({ t: "tab", tab: "evidence" }));
    expect(win.focus).toHaveBeenCalled();
  });

  it("marks on the strip the tab the window shows", async () => {
    await detach();

    act(() => other!.say({ t: "tab", tab: "systems" }));

    await waitFor(() => expect(within(strip()!).getByRole("tab", { name: "Systems" })).toHaveClass("active"));
  });

  it("selects an event ticked in the window, and tells the window what is selected", async () => {
    await detach();

    act(() => other!.say({ t: "toggleEvent", id: firstEvent.id }));

    expect(await screen.findByText(/1 event/)).toBeInTheDocument();
    await waitFor(() => expect(heard).toContainEqual({ t: "selection", sel: { events: [firstEvent.id], cards: [] } }));
  });

  it.each([
    ["Put back in the window", (o: DetailsLink) => o.say({ t: "putBack" })],
    ["the strip's button", () => fireEvent.click(screen.getByRole("button", { name: /^Put the details back/ }))],
    ["0", () => key("0")],
  ])("puts the pane back on the board with %s", async (_how, how) => {
    await detach();

    act(() => how(other!));

    await waitFor(() => expect(pane()).toHaveClass("side-pane"));
  });

  it("puts the pane back once its window is closed, however it went, and not while it reloads", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await detach();

      act(() => other!.say({ t: "ready" })); // the window reloaded, or shows another board
      await act(() => vi.advanceTimersByTimeAsync(WINDOW_CHECK_MS * 3));
      expect(strip()).toHaveClass("detached");

      win.closed = true;
      await act(() => vi.advanceTimersByTimeAsync(WINDOW_CHECK_MS + 1));
      expect(pane()).toHaveClass("side-pane");
    } finally {
      vi.useRealTimers();
    }
  });

  it("opens the pane on the board when its window is closed, though the pane was folded when the window opened", async () => {
    localStorage.setItem(FOLDED_KEY, "1");
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await detach("strip");

      win.closed = true;
      await act(() => vi.advanceTimersByTimeAsync(WINDOW_CHECK_MS + 1));

      expect(pane()).toHaveClass("side-pane");
      expect(localStorage.getItem(FOLDED_KEY)).toBe("0");
    } finally {
      vi.useRealTimers();
    }
  });

  it("says so, and keeps the pane, when the browser blocks the window", async () => {
    opened.mockReturnValue(null);
    await open();
    fireEvent.click(within(head()).getByRole("button", { name: "More" }));

    fireEvent.click(screen.getByRole("button", { name: "Open the details in their own window" }));

    expect(pane()).toHaveClass("side-pane");
    expect(latestToast()).toHaveTextContent("The browser blocked the window. Allow pop-ups for BlueMeld");
  });

  it("closes the window when the board is left", async () => {
    await detach();

    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });

    await waitFor(() => expect(heard).toContainEqual({ t: "close" }));
  });
});
