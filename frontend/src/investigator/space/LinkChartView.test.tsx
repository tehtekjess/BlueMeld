import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ApiCall } from "../../test/render";
import { failOnce, nth, reply } from "../../test/render";
import type { ChartBoard, ChartData, Keyframes } from "@shared/types";
import campaignReplay from "../../test/fixtures/api/campaign-replay.json";
import {
  boardNo,
  campaignOf,
  crowdedChart,
  drag,
  emptyChart,
  me,
  namedGroup,
  obsByValue,
  recordedChart,
  renderAsLee,
  stubSvgLayout,
  queryTitled,
  recordedQuestions,
  suggestionFor,
  titled,
  unnamedGroup,
  withClosedCampaign,
  wsId,
} from "./linkchart/chartTestKit";
import { chartStorageKeys } from "./linkchart/chartStorage";
import { CAMERA } from "./linkchart/geometry";
import { LinkChartView } from "./LinkChartView";

// The replay overlay draws a network map with d3; a canvas that records its calls stands in for it.
vi.mock("@shared/map/NetworkCanvas", async () => ({
  NetworkCanvas: (await import("./networkmap/fakeMapCanvasTestKit")).FakeMapCanvas,
}));

beforeAll(() => {
  stubSvgLayout();
});

afterEach(() => {
  vi.useRealTimers();
});

const data = recordedChart();
const b1 = boardNo(data, 1);
const b3 = boardNo(data, 3);
const b5 = boardNo(data, 5);
const boardName = (b: ChartBoard): string => `Board #${b.number}: ${b.title}`;
const positions = `/workspaces/${wsId}/chart/positions`;

function renderChart(routes: Record<string, unknown> = {}) {
  const onReplayChange = vi.fn();
  const out = renderAsLee(<LinkChartView wsId={wsId} onReplayChange={onReplayChange} />, routes);
  return { ...out, onReplayChange };
}

/** The chart as recorded, with board #1 pinned (and `more` nodes too). */
function pinned(...more: string[]): ChartData {
  return {
    ...recordedChart(),
    positions: Object.fromEntries([b1.id, ...more].map((id, i) => [id, { x: 100 * i, y: 40 }])),
  };
}

/** The numbers in a transform, "translate(x,y) scale(k)". */
const numbersIn = (transform: string | null): number[] => (transform?.match(/-?[\d.]+/g) ?? []).map(Number);
const panel = (): HTMLElement => screen.getByRole("complementary", { name: "Details" });
const chart = (): HTMLElement => screen.getByRole("group", { name: /^Link chart/ });
/** A group's label on the chart, by the start of its name. */
const groupLabel = (name: string): HTMLElement =>
  within(chart()).getByRole("button", { name: (n) => n.startsWith(name) });
const drawnBoard = (b: ChartBoard): Promise<HTMLElement> => screen.findByRole("button", { name: boardName(b) });

describe("mind map: loading", () => {
  it("shows a spinner while the chart loads", () => {
    renderChart({ "GET /workspaces/:ws/chart": () => new Promise(() => undefined) });

    expect(screen.getAllByText("Loading…")).toHaveLength(2);
  });

  it("shows a failed load with Try again, which loads the chart", async () => {
    let loads = 0;
    renderChart({
      "GET /workspaces/:ws/chart": () => (++loads > 1 ? recordedChart() : reply(500, { detail: "Database is down" })),
    });

    const [error] = await screen.findAllByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the mind map");
    expect(error).toHaveTextContent("Database is down");
    fireEvent.click(within(error!).getByRole("button", { name: "Try again" }));

    expect(await drawnBoard(b1)).toBeInTheDocument();
    expect(screen.queryByTestId("load-error")).not.toBeInTheDocument();
  });

  it("says a team with no boards has none yet", async () => {
    renderChart({ "GET /workspaces/:ws/chart": emptyChart(recordedChart()) });

    expect(await screen.findByText("No investigations yet")).toBeInTheDocument();
    expect(screen.getByText(/No boards are connected yet/)).toBeInTheDocument();
    expect(screen.getByText("Nothing needs attention.")).toBeInTheDocument();
  });

  it("names the empty chart in the organization's words (regression KD-39)", async () => {
    const labels = { ...me.org.labels, investigation: "Case", investigations: "Cases" };
    renderAsLee(
      <LinkChartView wsId={wsId} />,
      { "GET /workspaces/:ws/chart": emptyChart(recordedChart()) },
      { ...me, org: { ...me.org, labels } },
    );

    expect(await screen.findByText("No cases yet")).toBeInTheDocument();
    expect(
      screen.getByRole("group", { name: "Link chart: cases and the observables that connect them" }),
    ).toBeInTheDocument();
  });

  it("draws every board and the observables they share", async () => {
    renderChart();

    expect(await screen.findAllByRole("button", { name: /^Board #/ })).toHaveLength(data.boards.length);
    expect(screen.getByRole("button", { name: "domain cdn-update-service.net" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "user d.ortiz" })).toBeInTheDocument();
  });
});

describe("mind map: selecting", () => {
  it("opens a board's details when its card is clicked, and the board from there", async () => {
    renderChart();

    fireEvent.click(await drawnBoard(b1));

    expect(within(panel()).getByRole("tab", { name: "Details" })).toHaveAttribute("aria-selected", "true");
    expect(within(panel()).getByRole("heading", { name: b1.title })).toBeInTheDocument();
    fireEvent.click(within(panel()).getByRole("button", { name: "Open board" }));
    expect(screen.getByTestId("navigated-away")).toBeInTheDocument();
  });

  it.each(["Enter", " "])("selects a focused node with %j", async (key) => {
    renderChart();

    fireEvent.keyDown(await drawnBoard(b3), { key });

    expect(within(panel()).getByRole("heading", { name: b3.title })).toBeInTheDocument();
  });

  it("opens an observable's details when its pill is clicked", async () => {
    renderChart();
    await drawnBoard(b1);

    fireEvent.click(screen.getByRole("button", { name: "ip 203.0.113.44" }));

    expect(within(panel()).getByRole("heading", { name: "203.0.113.44" })).toBeInTheDocument();
    expect(within(panel()).getByText("IOC")).toBeInTheDocument();
  });

  it("opens a campaign from its label on the chart", async () => {
    const c = campaignOf(data);
    renderChart();
    await drawnBoard(b1);

    fireEvent.click(groupLabel(c.name));

    expect(within(panel()).getByText("Candidate campaign")).toBeInTheDocument();
    expect(within(panel()).getByRole("heading", { name: new RegExp(c.name) })).toBeInTheDocument();
  });

  it("opens a suggested link when its dashed line is clicked", async () => {
    const sugg = suggestionFor(data, b5.id);
    renderChart();
    await drawnBoard(b1);

    fireEvent.click(titled(sugg.reason));

    expect(within(panel()).getByRole("button", { name: "← Overview" })).toBeInTheDocument();
    expect(within(panel()).getAllByRole("button", { name: "Tag it and link" })).toHaveLength(1);
    expect(within(panel()).getByText(/link #5 to/)).toBeInTheDocument();
  });

  it("goes back to the overview when the empty background is clicked", async () => {
    renderChart();
    fireEvent.click(await drawnBoard(b1));

    fireEvent.click(screen.getByRole("group", { name: /^Link chart/ }));

    expect(within(panel()).getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "true");
    expect(within(panel()).getByText("Candidate campaigns")).toBeInTheDocument();
  });

  it("opens the questions about a node from its badge", async () => {
    renderChart();
    await drawnBoard(b1);

    fireEvent.click(titled("Questions answered"));

    expect(within(panel()).getByRole("tab", { name: /^Questions/ })).toHaveAttribute("aria-selected", "true");
    expect(within(panel()).getByText("ip 192.0.2.200")).toBeInTheDocument();
    expect(within(panel()).getByRole("button", { name: "Show all" })).toBeInTheDocument();
  });

  it("opens the Ask form about a board from its details", async () => {
    renderChart();
    fireEvent.click(await drawnBoard(b5));

    fireEvent.click(within(panel()).getByRole("button", { name: "Ask" }));

    expect(within(panel()).getByLabelText("About")).toHaveValue(`investigation:${b5.id}`);
  });

  it("shows a failed load of the questions in the Questions tab, with Try again", async () => {
    let loads = 0;
    renderChart({
      "GET /workspaces/:ws/questions": () =>
        ++loads > 1 ? recordedQuestions : reply(500, { detail: "Questions are offline" }),
    });
    await drawnBoard(b1);

    fireEvent.click(within(panel()).getByRole("tab", { name: /^Questions/ }));
    expect(within(panel()).getByTestId("load-error")).toHaveTextContent("Questions are offline");
    fireEvent.click(within(panel()).getByRole("button", { name: "Try again" }));

    expect(await within(panel()).findByText(nth(recordedQuestions, 1).text)).toBeInTheDocument();
  });

  it("goes back from the questions to the overview, showing every question next time", async () => {
    renderChart();
    await drawnBoard(b1);
    fireEvent.click(titled("Questions answered"));

    fireEvent.click(within(panel()).getByRole("tab", { name: "Overview" }));
    expect(within(panel()).getByText("Candidate campaigns")).toBeInTheDocument();
    fireEvent.click(within(panel()).getByRole("tab", { name: /^Questions/ }));

    expect(within(panel()).queryByRole("button", { name: "Show all" })).not.toBeInTheDocument();
  });

  it("loads the overview's questions again on Try again", async () => {
    const { api } = renderChart({ "GET /workspaces/:ws/questions": failOnce(recordedQuestions) });
    await drawnBoard(b1);
    const error = await within(panel()).findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the questions");

    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await within(panel()).findByRole("button", { name: /3 open questions/ })).toBeInTheDocument();
    expect(api.called(`GET /workspaces/${wsId}/questions`)).toHaveLength(2);
  });

  it("counts the open questions on the Questions tab", async () => {
    renderChart();

    expect(await screen.findByRole("tab", { name: /^Questions\s*3$/ })).toBeInTheDocument();
  });
});

describe("mind map: pins", () => {
  it("pins a node where it is dropped, for everyone", async () => {
    const { api } = renderChart({ [`PUT ${positions}`]: {} });

    drag(await drawnBoard(b1), { x: 10, y: 10 }, { x: 60, y: 80 });

    await waitFor(() => expect(api.called(`PUT ${positions}`)).toHaveLength(1));
    expect(api.called(`PUT ${positions}`)[0]?.body).toEqual({ positions: [{ node_id: b1.id, x: 60, y: 80 }] });
    expect(screen.getByRole("button", { name: "Release 1 pin" })).toBeInTheDocument();
  });

  it("treats a press that moves less than the click distance as a click, not a pin (regression KD-37)", async () => {
    const { api } = renderChart();

    drag(await drawnBoard(b1), { x: 10, y: 10 }, { x: 12, y: 11 });

    expect(api.called(`PUT ${positions}`)).toHaveLength(0);
    expect(screen.queryByRole("button", { name: /^Release/ })).not.toBeInTheDocument();
  });

  it("releases a pin on double-click", async () => {
    const { api } = renderChart({ "GET /workspaces/:ws/chart": pinned(), [`PUT ${positions}`]: {} });

    fireEvent.dblClick(await drawnBoard(b1));

    await waitFor(() => expect(api.called(`PUT ${positions}`)).toHaveLength(1));
    expect(api.called(`PUT ${positions}`)[0]?.body).toEqual({ unpin: [b1.id] });
    expect(screen.queryByRole("button", { name: /^Release/ })).not.toBeInTheDocument();
  });

  it("does nothing on double-click of a node nobody pinned", async () => {
    const { api } = renderChart();

    fireEvent.dblClick(await drawnBoard(b1));

    expect(api.called(`PUT ${positions}`)).toHaveLength(0);
  });

  it("releases every pin with Release, and reloads the chart", async () => {
    const { api } = renderChart({ "GET /workspaces/:ws/chart": pinned(b3.id), [`POST ${positions}/reset`]: {} });

    fireEvent.click(await screen.findByRole("button", { name: "Release 2 pins" }));

    await waitFor(() => expect(api.called(`GET /workspaces/${wsId}/chart`)).toHaveLength(2));
    expect(api.called(`POST ${positions}/reset`)).toHaveLength(1);
  });

  it("releases the pins once when Release is clicked again before the chart reloads (regression: each click reset them)", async () => {
    const chartLoads = vi
      .fn()
      .mockReturnValueOnce(pinned(b3.id))
      .mockReturnValue(new Promise(() => undefined));
    const { api } = renderChart({ "GET /workspaces/:ws/chart": chartLoads, [`POST ${positions}/reset`]: {} });
    const release = await screen.findByRole("button", { name: "Release 2 pins" });

    fireEvent.click(release);
    fireEvent.click(release);
    await waitFor(() => expect(api.called(`GET /workspaces/${wsId}/chart`).length).toBeGreaterThan(1));
    fireEvent.click(release);

    expect(api.called(`POST ${positions}/reset`)).toHaveLength(1);
    expect(release).toBeDisabled();
  });

  it("says why a pin was not saved, and lets the node go (regression W2-FA-17: it showed as pinned)", async () => {
    renderChart({ [`PUT ${positions}`]: reply(409, { detail: "Positions are being reset" }) });

    drag(await drawnBoard(b1), { x: 10, y: 10 }, { x: 60, y: 80 });

    expect(await screen.findByText("Positions are being reset")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Release/ })).not.toBeInTheDocument();
  });

  it("shows another person's release of every pin, also of a node pinned here (regression W2-FA-17: it stayed pinned)", async () => {
    const chartLoads = vi.fn().mockReturnValue(recordedChart());
    const { api, client } = renderChart({ "GET /workspaces/:ws/chart": chartLoads, [`PUT ${positions}`]: {} });
    drag(await drawnBoard(b1), { x: 10, y: 10 }, { x: 60, y: 80 });
    await waitFor(() => expect(api.called(`PUT ${positions}`)).toHaveLength(1));
    expect(await screen.findByRole("button", { name: "Release 1 pin" })).toBeInTheDocument();

    // someone else releases every pin: the live update reloads a chart with none
    await act(() => client.invalidateQueries({ queryKey: ["chart", wsId] }));

    await waitFor(() => expect(screen.queryByRole("button", { name: /^Release/ })).not.toBeInTheDocument());
  });

  it("keeps the pins and says why when releasing them fails", async () => {
    renderChart({
      "GET /workspaces/:ws/chart": pinned(),
      [`POST ${positions}/reset`]: reply(403, { detail: "Only members may move the chart" }),
    });

    fireEvent.click(await screen.findByRole("button", { name: "Release 1 pin" }));

    expect(await screen.findByText("Only members may move the chart")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Release 1 pin" })).toBeInTheDocument();
  });
});

describe("mind map: groups", () => {
  it("collapses a group from its panel, and a double-click expands it again", async () => {
    renderChart();
    await drawnBoard(b1);
    fireEvent.click(groupLabel("Unnamed group"));

    fireEvent.click(within(panel()).getByRole("button", { name: "Collapse" }));

    const collapsed = await screen.findByRole("button", { name: "Collapsed group: Unnamed group" });
    expect(screen.queryByRole("button", { name: boardName(b3) })).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(chartStorageKeys.collapsed(wsId)) ?? "[]")).toEqual([unnamedGroup(data).id]);
    fireEvent.dblClick(collapsed);
    expect(await drawnBoard(b3)).toBeInTheDocument();
  });

  it("selects a closed campaign on double-click instead of expanding it", async () => {
    localStorage.setItem(chartStorageKeys.scope(wsId), '"all"');
    const closed = withClosedCampaign(recordedChart());
    const c = campaignOf(closed);
    renderChart({ "GET /workspaces/:ws/chart": closed });

    fireEvent.dblClick(await screen.findByRole("button", { name: `Collapsed group: ${c.name}` }));

    expect(within(panel()).getByText("Candidate campaign")).toBeInTheDocument();
    expect(within(panel()).getByRole("button", { name: "Reopen campaign" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: `Collapsed group: ${c.name}` })).toBeInTheDocument();
  });

  it("leaves a closed campaign out of the working set, and shows it under Everything", async () => {
    const closed = withClosedCampaign(recordedChart());
    const c = campaignOf(closed);
    renderChart({ "GET /workspaces/:ws/chart": closed });
    await drawnBoard(b3);

    expect(screen.queryByRole("button", { name: `Collapsed group: ${c.name}` })).not.toBeInTheDocument();
    expect(within(panel()).getByText(/Left out of the working set: 1 closed campaign/)).toBeInTheDocument();
    fireEvent.click(within(panel()).getByRole("button", { name: "Show everything" }));

    expect(await screen.findByRole("button", { name: `Collapsed group: ${c.name}` })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Everything" })).toHaveAttribute("aria-selected", "true");
  });

  it("says when the chart is crowded and collapses the largest group", async () => {
    renderChart({ "GET /workspaces/:ws/chart": crowdedChart(recordedChart(), 150) });

    expect(await screen.findByText(/The chart is crowded, so the largest group is collapsed/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Collapsed group: Unnamed group" })).toBeInTheDocument();
  });
});

describe("mind map: finding and focusing", () => {
  it("dims what doesn't match the search", async () => {
    renderChart();
    await drawnBoard(b1);

    fireEvent.change(screen.getByRole("textbox", { name: "Find on the chart" }), { target: { value: "203.0" } });

    expect(screen.getByRole("button", { name: "ip 203.0.113.44" })).not.toHaveClass("dim");
    expect(screen.getByRole("button", { name: boardName(b1) })).toHaveClass("dim");
  });

  it("says when the search finds nothing", async () => {
    renderChart();
    await drawnBoard(b1);

    fireEvent.change(screen.getByRole("textbox", { name: "Find on the chart" }), {
      target: { value: "nowhere.example" },
    });

    expect(screen.getByText("No matches")).toBeInTheDocument();
  });

  it("finds a board folded into a collapsed group, and on Enter opens the group and goes to it", async () => {
    renderChart({ "GET /workspaces/:ws/chart": crowdedChart(recordedChart(), 150) });
    const card = await screen.findByRole("button", { name: "Collapsed group: Unnamed group" });
    const search = screen.getByRole("textbox", { name: "Find on the chart" });

    fireEvent.change(search, { target: { value: b3.title } });

    expect(screen.getByText("1 match")).toBeInTheDocument();
    expect(card.querySelector("text.found")).toHaveTextContent("1 found inside");
    expect(card).not.toHaveClass("dim");
    fireEvent.keyDown(search, { key: "Enter" });

    expect(await drawnBoard(b3)).not.toHaveClass("dim");
    expect(screen.queryByRole("button", { name: "Collapsed group: Unnamed group" })).not.toBeInTheDocument();
    expect(screen.getByText("1 of 1 match")).toBeInTheDocument();
    expect(within(panel()).getByRole("button", { name: "Open board" })).toBeInTheDocument();
  });

  it("steps through the matches in a steady order, round and round, and back with Shift+Enter (regression: an opened group reordered them)", async () => {
    const g = unnamedGroup(data);
    localStorage.setItem(chartStorageKeys.collapsed(wsId), JSON.stringify([g.id]));
    renderChart();
    await screen.findByRole("button", { name: "Collapsed group: Unnamed group" });
    const search = screen.getByRole("textbox", { name: "Find on the chart" });
    const selected = (value: string) => within(panel()).findByRole("heading", { name: value });
    // "0." is in 192.0.2.200 (folded into the group) and 203.0.113.44 (drawn), in that order on the chart
    fireEvent.change(search, { target: { value: "0." } });
    expect(screen.getByText("2 matches")).toBeInTheDocument();

    fireEvent.keyDown(search, { key: "Enter" });
    expect(await selected("192.0.2.200")).toBeInTheDocument();
    expect(screen.getByText("1 of 2 matches")).toBeInTheDocument();
    fireEvent.keyDown(search, { key: "Enter" });
    expect(await selected("203.0.113.44")).toBeInTheDocument();
    expect(screen.getByText("2 of 2 matches")).toBeInTheDocument();
    fireEvent.keyDown(search, { key: "Enter" });
    expect(await selected("192.0.2.200")).toBeInTheDocument();
    fireEvent.keyDown(search, { key: "Enter", shiftKey: true });
    expect(await selected("203.0.113.44")).toBeInTheDocument();
    expect(screen.getByText("2 of 2 matches")).toBeInTheDocument();
  });

  it("opens a group to show a match for this visit only, leaving the viewer's own collapse as it was", async () => {
    const g = unnamedGroup(data);
    localStorage.setItem(chartStorageKeys.collapsed(wsId), JSON.stringify([g.id]));
    renderChart();
    await screen.findByRole("button", { name: "Collapsed group: Unnamed group" });
    const search = screen.getByRole("textbox", { name: "Find on the chart" });

    fireEvent.change(search, { target: { value: b3.title } });
    fireEvent.keyDown(search, { key: "Enter" });

    expect(await drawnBoard(b3)).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(chartStorageKeys.collapsed(wsId)) ?? "[]")).toEqual([g.id]);
    expect(localStorage.getItem(chartStorageKeys.expanded(wsId)) ?? "[]").toBe("[]");
  });

  it("moves the camera to a match on Enter, not while the search is typed", async () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ width: 800, height: 600 }),
    );
    renderChart();
    await drawnBoard(b1);
    const viewport = chart().querySelector(":scope > g")!;
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
    const before = viewport.getAttribute("transform");
    const search = screen.getByRole("textbox", { name: "Find on the chart" });

    fireEvent.change(search, { target: { value: b3.title } });
    vi.advanceTimersByTime(CAMERA.durationMs * 2);
    expect(viewport.getAttribute("transform")).toBe(before);
    fireEvent.keyDown(search, { key: "Enter" });
    vi.advanceTimersByTime(CAMERA.durationMs * 2);

    expect(viewport.getAttribute("transform")).not.toBe(before);
  });

  it("opens a collapsed group to go to a board picked in its panel", async () => {
    const g = namedGroup(data);
    localStorage.setItem(chartStorageKeys.collapsed(wsId), JSON.stringify([g.id]));
    renderChart();
    fireEvent.click(await screen.findByRole("button", { name: `Collapsed group: ${campaignOf(data).name}` }));

    fireEvent.click(within(panel()).getByRole("button", { name: (n) => n.startsWith("#1") && n.includes(b1.title) }));

    expect(await drawnBoard(b1)).toHaveClass("sel");
    expect(screen.queryByRole("button", { name: `Collapsed group: ${campaignOf(data).name}` })).not.toBeInTheDocument();
  });

  it("focuses on a board and what is within two steps, until Show everything", async () => {
    renderChart();
    fireEvent.click(await drawnBoard(b3));

    fireEvent.click(within(panel()).getByRole("button", { name: "Focus" }));

    expect(
      await screen.findByText(/Focused on #3 and what is within two steps of it · 3 other items hidden/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: boardName(b1) })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show everything" }));
    expect(await drawnBoard(b1)).toBeInTheDocument();
  });

  it.each([
    ["an observable", "ip 203.0.113.44", "203.0.113.44"],
    ["a campaign", "Invoice lure", "Invoice lure to an HR foothold"],
  ])("focuses on %s, naming it in the banner", async (_case, node, named) => {
    renderChart();
    await drawnBoard(b1);
    fireEvent.click(within(chart()).getByRole("button", { name: (n) => n.startsWith(node) }));

    fireEvent.click(within(panel()).getByRole("button", { name: "Focus" }));

    expect(await screen.findByText(new RegExp(`Focused on ${named} and what is within two steps`))).toBeInTheDocument();
  });

  it("hides suggested links when Suggested links is off", async () => {
    const sugg = suggestionFor(data, b5.id);
    renderChart();
    await drawnBoard(b1);

    fireEvent.click(screen.getByRole("checkbox", { name: "Suggested links" }));

    expect(queryTitled(sugg.reason)).toBeNull();
  });

  it("offers What's new only after a first visit", async () => {
    renderChart();

    expect(await screen.findByRole("checkbox", { name: "New since my last visit" })).toBeDisabled();
  });

  it("marks what is new since the last visit", async () => {
    // The last visit was an hour after the recording; board #5 opened an hour after that.
    const recordedAt = Date.parse(data.range.last ?? "");
    localStorage.setItem(chartStorageKeys.visit(wsId), new Date(recordedAt + 3_600_000).toISOString());
    const later = recordedChart();
    const openedSince = new Date(recordedAt + 2 * 3_600_000).toISOString();
    later.boards = later.boards.map((b) => (b.id === b5.id ? { ...b, opened_at: openedSince } : b));
    renderChart({ "GET /workspaces/:ws/chart": later });
    await drawnBoard(b5);

    fireEvent.click(screen.getByRole("checkbox", { name: "New since my last visit" }));

    expect(within(screen.getByRole("button", { name: boardName(b5) })).getByText("NEW")).toBeInTheDocument();
    expect(within(screen.getByRole("button", { name: boardName(b1) })).queryByText("NEW")).not.toBeInTheDocument();
  });

  it("zooms in and out with the zoom buttons", async () => {
    renderChart();
    await drawnBoard(b1);
    const viewport = screen.getByRole("group", { name: /^Link chart/ }).querySelector(":scope > g")!;

    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(viewport.getAttribute("transform")).toMatch(/scale\(1\.25\)$/);
    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(viewport.getAttribute("transform")).toMatch(/scale\(1\)$/);
  });

  it("fits everything back into view", async () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ width: 800, height: 600 }),
    );
    renderChart();
    await drawnBoard(b1);
    const viewport = chart().querySelector(":scope > g")!;
    const fitted = viewport.getAttribute("transform");
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });

    fireEvent.click(screen.getByRole("button", { name: "Fit everything" }));
    vi.advanceTimersByTime(CAMERA.durationMs);

    // close to two places: rounding both sides to three flipped at an edge (44.384 against 44.385)
    const now = numbersIn(viewport.getAttribute("transform"));
    numbersIn(fitted).forEach((v, i) => expect(now[i]).toBeCloseTo(v, 2));
  });
});

describe("mind map: as of a past day", () => {
  /** The day the samples were recorded, which every recorded board opened on. */
  const recordedDay = (data.range.first ?? "").slice(0, 10);
  /** Noon two days after the recorded boards opened. */
  const twoDaysLater = (): Date => new Date(Date.parse(`${recordedDay}T12:00:00Z`) + 2 * 86_400_000);

  /** Today is two days after the first board, so the slider has three days. */
  function renderPast(routes: Record<string, unknown> = {}) {
    vi.useFakeTimers({ toFake: ["Date"], now: twoDaysLater() });
    return renderChart({
      "GET /workspaces/:ws/chart": (call: ApiCall) =>
        call.query.get("at") ? { ...pinned(), at: call.query.get("at") } : pinned(),
      ...routes,
    });
  }

  async function goBack() {
    fireEvent.change(await screen.findByLabelText("As of"), { target: { value: "0" } });
    await screen.findByText(/The chart as it stood at the end of/);
  }

  it("loads the chart as it stood at the end of the day picked, and goes back to today", async () => {
    const { api } = renderPast();

    await goBack();

    // the day's last instant, so a board opened in its last second is on it (regression W2-FA T2#13)
    expect(api.calls.find((c) => c.query.get("at"))?.query.get("at")).toBe(`${recordedDay}T23:59:59.999999Z`);
    fireEvent.click(screen.getByRole("button", { name: "Back to today" }));
    expect(screen.queryByText(/The chart as it stood/)).not.toBeInTheDocument();
    expect(screen.getByText("Today")).toBeInTheDocument();
  });

  it("keeps the pins: nothing to release, and a double-click or a drag saves nothing", async () => {
    const { api } = renderPast();
    await goBack();

    fireEvent.dblClick(await drawnBoard(b1));
    drag(screen.getByRole("button", { name: boardName(b3) }), { x: 10, y: 10 }, { x: 90, y: 90 });

    expect(screen.queryByRole("button", { name: /^Release/ })).not.toBeInTheDocument();
    expect(api.called(`PUT ${positions}`)).toHaveLength(0);
  });

  it("shows no suggestions and offers no changes in the panels", async () => {
    renderPast();
    await goBack();
    await drawnBoard(b1);

    expect(queryTitled(suggestionFor(data, b5.id).reason)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: boardName(b5) }));
    expect(within(panel()).queryByRole("button", { name: "Ask" })).not.toBeInTheDocument();
    fireEvent.click(within(panel()).getByRole("tab", { name: /^Questions/ }));
    expect(within(panel()).queryByRole("button", { name: "Ask a question" })).not.toBeInTheDocument();
  });

  it("shows a failed load of a past day as an error", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: twoDaysLater() });
    renderChart({
      "GET /workspaces/:ws/chart": (call: ApiCall) =>
        call.query.get("at") ? reply(500, { detail: "The archive is offline" }) : recordedChart(),
    });

    fireEvent.change(await screen.findByLabelText("As of"), { target: { value: "1" } });

    expect((await screen.findAllByTestId("load-error"))[0]).toHaveTextContent("The archive is offline");
  });
});

describe("mind map: campaign replay", () => {
  async function replayCampaign() {
    await drawnBoard(b1);
    fireEvent.click(groupLabel(campaignOf(data).name));
    fireEvent.click(within(panel()).getByRole("button", { name: "Replay" }));
  }

  it("plays the campaign's draft replay over the chart, and tells the space", async () => {
    const { api, onReplayChange } = renderChart({ "GET /campaigns/:id/replay": campaignReplay });

    await replayCampaign();

    expect(
      await screen.findByText("Draft replay of this campaign's boards; includes in-progress events"),
    ).toBeInTheDocument();
    expect(api.called(`GET /campaigns/${campaignOf(data).id}/replay`)).toHaveLength(1);
    await waitFor(() => expect(onReplayChange).toHaveBeenLastCalledWith(true));
    fireEvent.click(screen.getByRole("button", { name: "Close replay" }));
    await waitFor(() => expect(onReplayChange).toHaveBeenLastCalledWith(false));
  });

  it("links the replay's boards to the team's boards", async () => {
    renderChart({ "GET /campaigns/:id/replay": campaignReplay });
    await replayCampaign();
    await screen.findByRole("button", { name: "Close replay" });

    fireEvent.click(screen.getByRole("button", { name: "Last step" }));

    const board = nth((campaignReplay as unknown as Keyframes).steps, -1).card.investigation!;
    expect(await screen.findByRole("link", { name: `#${board.number} ${board.title}` })).toHaveAttribute(
      "href",
      `/app/w/${wsId}/i/${board.id}`,
    );
  });

  it("opens the ATT&CK view filtered to the campaign", async () => {
    renderChart();
    await drawnBoard(b1);
    fireEvent.click(groupLabel(campaignOf(data).name));

    fireEvent.click(within(panel()).getByRole("button", { name: "Open in ATT&CK →" }));

    expect(screen.getByTestId("navigated-away")).toBeInTheDocument();
  });

  it("says when the campaign's boards have no events to replay yet", async () => {
    const none: Keyframes = { ...(campaignReplay as unknown as Keyframes), steps: [] };
    renderChart({ "GET /campaigns/:id/replay": none });

    await replayCampaign();

    expect(await screen.findByText("No events to replay yet")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Back to the chart" }));
    expect(screen.queryByText("No events to replay yet")).not.toBeInTheDocument();
  });

  it("says why a replay could not load", async () => {
    renderChart({ "GET /campaigns/:id/replay": reply(500, { detail: "Replay service unavailable" }) });

    await replayCampaign();

    expect(await screen.findByText("Replay service unavailable")).toBeInTheDocument();
  });
});

describe("mind map: observables", () => {
  it("shows which boards saw an observable", async () => {
    const domain = obsByValue(data, "cdn-update-service.net");
    renderChart();
    await drawnBoard(b1);

    fireEvent.click(screen.getByRole("button", { name: `domain ${domain.value}` }));

    expect(within(panel()).getByRole("button", { name: `#1 ${b1.title}` })).toBeInTheDocument();
    expect(within(panel()).getByRole("button", { name: `#2 ${boardNo(data, 2).title}` })).toBeInTheDocument();
  });
});
