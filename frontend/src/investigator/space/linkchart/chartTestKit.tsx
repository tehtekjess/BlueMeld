// Test helpers for the mind map (the link chart): the recorded chart, questions and people, the side
// panels' context built from them, the routes the page loads, the stand-ins jsdom needs to draw the
// d3 canvas, and mouse gestures d3-drag can follow.
//
//   const data = recordedChart();
//   const ctx = ctxFor(data);
//   const { api } = renderAsLee(<ChartPanel ctx={ctx} sel={{ kind: "board", id: boardNo(data, 1).id }} />);
import type { ReactElement } from "react";
import { createEvent, fireEvent } from "@testing-library/react";
import { vi } from "vitest";
import type {
  Campaign,
  ChartBoard,
  ChartData,
  ChartGroup,
  ChartObservable,
  ChartSuggestion,
  Me,
  Question,
  ThreatActor,
} from "@shared/types";
import { mockApi, nth, renderPage } from "../../../test/render";
import chart from "../../../test/fixtures/api/workspace-chart.json";
import people from "../../../test/fixtures/api/workspace-question-people.json";
import questions from "../../../test/fixtures/api/workspace-questions.json";
import actors from "../../../test/fixtures/api/threat-actors.json";
import observable from "../../../test/fixtures/api/intel-observable.json";
import meInvestigator from "../../../test/fixtures/api/me-investigator.json";
import type { ChartCtx } from "./chartCtx";
import { buildView, type ViewSettings } from "./model";

/** Lee Park, a lead of Blue team 1, who asked most of the recorded questions. */
export const me = meInvestigator as unknown as Me;
export const wsId = nth(me.workspaces, 0).id;
export const recordedQuestions = questions as unknown as Question[];
export const threatActors = actors as unknown as ThreatActor[];

/** A fresh copy of the recorded chart: five open boards, a named campaign of three and an unnamed
 * group of two, and two suggested links. */
export function recordedChart(): ChartData {
  return structuredClone(chart) as unknown as ChartData;
}

/** Board #`n` of `data`. */
export function boardNo(data: ChartData, n: number): ChartBoard {
  const b = data.boards.find((x) => x.number === n);
  if (!b) throw new Error(`The chart has no board #${n}`);
  return b;
}

/** The observable of `data` with this value. */
export function obsByValue(data: ChartData, value: string): ChartObservable {
  const o = data.observables.find((x) => x.value === value);
  if (!o) throw new Error(`The chart has no observable ${value}`);
  return o;
}

/** The suggested link to board `boardId`. */
export function suggestionFor(data: ChartData, boardId: string): ChartSuggestion {
  const sg = data.suggestions.find((x) => x.investigation_id === boardId);
  if (!sg) throw new Error(`The chart suggests nothing for ${boardId}`);
  return sg;
}

/** The recorded campaign. */
export function campaignOf(data: ChartData): Campaign {
  return nth(data.campaigns, 0);
}

/** The group the recorded campaign names. */
export function namedGroup(data: ChartData): ChartGroup {
  const g = data.groups.find((x) => x.campaign_id);
  if (!g) throw new Error("The chart has no named group");
  return g;
}

/** The group nobody has named yet. */
export function unnamedGroup(data: ChartData): ChartGroup {
  const g = data.groups.find((x) => !x.campaign_id);
  if (!g) throw new Error("The chart has no unnamed group");
  return g;
}

/** `data` with the recorded campaign changed by `patch`. */
export function withCampaign(data: ChartData, patch: Partial<Campaign>): ChartData {
  const c = campaignOf(data);
  return { ...data, campaigns: data.campaigns.map((x) => (x.id === c.id ? { ...x, ...patch } : x)) };
}

/** `data` with the named campaign closed: its group too. */
export function withClosedCampaign(data: ChartData): ChartData {
  const g = namedGroup(data);
  const closed = withCampaign(data, { status: "closed", closed_at: data.range.last });
  return { ...closed, groups: closed.groups.map((x) => (x.id === g.id ? { ...x, closed: true } : x)) };
}

/** `data` with nothing on it: a team that has no boards yet. */
export function emptyChart(data: ChartData): ChartData {
  return {
    ...data,
    boards: [],
    observables: [],
    edges: [],
    links: [],
    suggestions: [],
    groups: [],
    campaigns: [],
    questions: {},
  };
}

/** `data` with `count` more IP addresses in the unnamed group, enough to crowd the chart. */
export function crowdedChart(data: ChartData, count: number): ChartData {
  const g = unnamedGroup(data);
  const extra = Array.from({ length: count }, (_, i) => ({
    ...obsByValue(data, "d.ortiz"),
    id: `obs_crowd_${i}`,
    type: "ip",
    value: `10.9.${i}.1`,
  }));
  return {
    ...data,
    observables: [...data.observables, ...extra],
    groups: data.groups.map((x) =>
      x.id === g.id ? { ...x, observable_ids: [...x.observable_ids, ...extra.map((o) => o.id)] } : x,
    ),
  };
}

/** Everything drawn, as the "Everything" scope shows it. */
export const everything: ViewSettings = {
  scope: "all",
  collapsed: new Set(),
  focus: null,
  showSuggestions: true,
  newSince: null,
  budget: 150,
};

/** The side panels' context for `data` (everything drawn), with every page action a mock. */
export function ctxFor(
  data: ChartData,
  o: Partial<Omit<ChartCtx, "view">> & { settings?: Partial<ViewSettings> } = {},
): ChartCtx {
  const { settings, ...rest } = o;
  return {
    wsId,
    data,
    view: buildView(data, { ...everything, ...settings }),
    readOnly: false,
    boards: new Map(data.boards.map((b) => [b.id, b])),
    obs: new Map(data.observables.map((x) => [x.id, x])),
    campaigns: new Map(data.campaigns.map((c) => [c.id, c])),
    collapsed: new Set(),
    questions: recordedQuestions,
    select: vi.fn(),
    focus: vi.fn(),
    setCollapsed: vi.fn(),
    showEverything: vi.fn(),
    openBoard: vi.fn(),
    openAttack: vi.fn(),
    replay: vi.fn(),
    refresh: vi.fn(),
    showQuestions: vi.fn(),
    ask: vi.fn(),
    ...rest,
  };
}

/** What the chart page and its panels load, answered with the recordings; `routes` add or replace answers. */
export function chartRoutes(routes: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    "GET /workspaces/:ws/chart": recordedChart(),
    "GET /workspaces/:ws/questions": recordedQuestions,
    "GET /workspaces/:ws/questions/people": people,
    "GET /workspaces/:ws/questions/returned": [],
    "GET /threat-actors": threatActors,
    "GET /investigations/:id/evidence": [],
    // a value's page, for its links to other values: none unless a test says so
    "GET /observables/:id": { ...observable, relations: [] },
    ...routes,
  };
}

/** Render `ui` as Lee (or `who`), with the API answering `chartRoutes(routes)`. */
export function renderAsLee(
  ui: ReactElement,
  routes: Record<string, unknown> = {},
  who: Me = me,
): ReturnType<typeof renderPage> & { api: ReturnType<typeof mockApi> } {
  const api = mockApi(chartRoutes(routes));
  return { ...renderPage(ui, { me: who }), api };
}

/** The width every SVG text measures in tests. */
const TEXT_WIDTH = 60;

/** jsdom lays out no SVG: give text a width, and the chart's `<svg>` the size d3-zoom reads. Call it
 * once per test file (each file has its own DOM). */
export function stubSvgLayout(width = 800, height = 600): void {
  Object.defineProperty(SVGElement.prototype, "getComputedTextLength", {
    configurable: true,
    value: () => TEXT_WIDTH,
  });
  Object.defineProperty(SVGSVGElement.prototype, "width", {
    configurable: true,
    get: () => ({ baseVal: { value: width } }),
  });
  Object.defineProperty(SVGSVGElement.prototype, "height", {
    configurable: true,
    get: () => ({ baseVal: { value: height } }),
  });
}

/** The chart element whose tooltip (its SVG `<title>`) reads `text`, or null: a line, a badge. */
export function queryTitled(text: string): Element | null {
  return [...document.querySelectorAll("title")].find((t) => t.textContent === text)?.parentElement ?? null;
}

/** The chart element whose tooltip reads `text`; fails when there is none. */
export function titled(text: string): Element {
  const el = queryTitled(text);
  if (!el) throw new Error(`Nothing on the chart has the tooltip "${text}"`);
  return el;
}

/** Fire a mouse event that d3-drag can follow: it reads `view`, which jsdom won't take in the constructor. */
function mouse(type: "mouseDown" | "mouseMove" | "mouseUp", target: Element | Window, x: number, y: number): void {
  const ev = createEvent[type](target, { clientX: x, clientY: y });
  Object.defineProperty(ev, "view", { value: window });
  fireEvent(target, ev);
}

/** Drag `node` from one point on the screen to another, as a person does with the mouse. */
export function drag(node: Element, from: { x: number; y: number }, to: { x: number; y: number }): void {
  mouse("mouseDown", node, from.x, from.y);
  mouse("mouseMove", window, to.x, to.y);
  mouse("mouseUp", window, to.x, to.y);
}

/** The click a browser also sends "dblclick" for: the second in quick succession. */
const DOUBLE_CLICK = 2;

/**
 * Clicks `target` `times` times in quick succession, as a mouse does: each press, release and click
 * counts the ones before it (`detail`), and the second also fires "dblclick". Two times is a
 * double-click. `whileHeld` runs while each press is held (time passing, the hand moving).
 */
export function clickRapidly(
  target: Element,
  times: number,
  { whileHeld = () => undefined, ...init }: MouseEventInit & { whileHeld?: () => void } = {},
): void {
  // d3-zoom listens on the press's window (`view`), which jsdom won't take when the event is made
  const press = (make: typeof createEvent.mouseDown, detail: number): void => {
    const ev = make(target, { ...init, detail });
    Object.defineProperty(ev, "view", { value: window });
    fireEvent(target, ev);
  };
  for (let detail = 1; detail <= times; detail++) {
    press(createEvent.mouseDown, detail);
    whileHeld();
    press(createEvent.mouseUp, detail);
    fireEvent.click(target, { ...init, detail });
    if (detail === DOUBLE_CLICK) fireEvent.doubleClick(target, { ...init, detail });
  }
}
