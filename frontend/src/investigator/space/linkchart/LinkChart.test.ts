import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { fireEvent } from "@testing-library/react";
import type { ChartBoard, ChartData } from "@shared/types";
import type { Pins } from "./chartTypes";
import {
  boardNo,
  clickRapidly,
  drag,
  everything,
  namedGroup,
  obsByValue,
  recordedChart,
  stubSvgLayout,
  suggestionFor,
  titled,
  unnamedGroup,
  withClosedCampaign,
} from "./chartTestKit";
import { CAMERA, ZOOM } from "./geometry";
import { LinkChart } from "./LinkChart";
import { buildView, type ViewSettings } from "./model";

beforeAll(() => {
  // jsdom does not measure SVG text, nor give the svg a size
  stubSvgLayout();
});

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

const data = recordedChart();
const b1 = boardNo(data, 1);
const b3 = boardNo(data, 3);
const b5 = boardNo(data, 5);

/** A host element with a size, as a laid-out page gives it (jsdom gives none). */
function sizedHost(width = 800, height = 600): HTMLElement {
  const host = document.createElement("div");
  host.getBoundingClientRect = () => DOMRect.fromRect({ width, height });
  return host;
}

function draw(
  o: { readOnly?: boolean; settings?: Partial<ViewSettings>; pins?: Pins; chart?: ChartData; host?: HTMLElement } = {},
) {
  const host = o.host ?? document.createElement("div");
  document.body.append(host);
  const cb = {
    onSelect: vi.fn(),
    onGoTo: vi.fn(),
    onPin: vi.fn(),
    onUnpin: vi.fn(),
    onExpand: vi.fn(),
    onQuestions: vi.fn(),
  };
  const c = new LinkChart(host, cb);
  const view = buildView(o.chart ?? recordedChart(), { ...everything, showSuggestions: false, ...o.settings });
  c.setReadOnly(o.readOnly ?? false);
  c.setView(view, o.pins ?? { [b1.id]: { x: 10, y: 20 } }, false);
  return { c, cb, host, view };
}

/** Drawing 400 boards in jsdom takes seconds, and longer under coverage on a busy machine. */
const MANY_BOARDS = { timeout: 30_000 };
const nodeOf = (b: ChartBoard): SVGGElement =>
  document.querySelector<SVGGElement>(`g.lc-node[aria-label^="Board #${b.number}:"]`)!;
const viewport = (c: LinkChart): SVGGElement => c.svg.querySelector<SVGGElement>(":scope > g")!;
/** The numbers in a transform, "translate(x,y) scale(k)". */
const numbersIn = (transform: string | null): number[] => (transform?.match(/-?[\d.]+/g) ?? []).map(Number);
/** The scale of the chart's zoom ("k" of its transform). */
const scaleOf = (c: LinkChart): number =>
  Number(/scale\(([\d.]+)\)/.exec(viewport(c).getAttribute("transform") ?? "")?.[1]);

describe("link chart canvas", () => {
  it("releases a pin on double-click today", () => {
    const { cb } = draw();
    const node = nodeOf(b1);
    expect(node.querySelector(".lc-pin title")?.textContent).toBe(
      "Pinned where someone put it. Double-click to release it.",
    );
    node.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(cb.onUnpin).toHaveBeenCalledWith(b1.id);
  });

  it("keeps pins in the read-only 'as of' view (regression: double-click released the pin on the server)", () => {
    const { cb } = draw({ readOnly: true });
    const node = nodeOf(b1);
    expect(node.querySelector(".lc-pin title")?.textContent).toBe("Pinned where someone put it.");
    node.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(cb.onUnpin).not.toHaveBeenCalled();
  });

  it("is a named group of focusable nodes, not an image (regression: role=img hid its node buttons from screen readers)", () => {
    const { c } = draw();

    expect(c.svg).toHaveAttribute("role", "group");
    expect(c.svg).toHaveAttribute("aria-label", "Link chart: investigations and the observables that connect them");
    expect(nodeOf(b1)).toHaveAttribute("role", "button");
  });

  it("removes itself from the page when destroyed", () => {
    const { c, host } = draw();

    c.destroy();

    expect(host.querySelector("svg")).toBeNull();
  });

  it("draws the next view without the nodes that left it", () => {
    const { c } = draw();
    const g = namedGroup(data);

    c.setView(buildView(recordedChart(), { ...everything, collapsed: new Set([g.id]) }), {}, true);

    expect(nodeOf(b1)).toBeNull();
    expect(
      document.querySelector(`g.lc-node[aria-label="Collapsed group: ${data.campaigns[0]!.name}"]`),
    ).not.toBeNull();
  });
});

describe("drawing nodes", () => {
  it("marks a closed board", () => {
    const closed = recordedChart();
    closed.boards = closed.boards.map((b) => (b.id === b3.id ? { ...b, status: "closed" } : b));

    draw({ chart: closed });

    expect(nodeOf(b3)).toHaveClass("closed");
  });

  it("explains an observable's IOC state and how many boards saw it", () => {
    draw();

    expect(titled(`ip 203.0.113.44\nIOC · on 1 board`)).toHaveClass("ioc-yes");
    expect(titled(`user d.ortiz\nNot assessed · on 2 boards`)).toHaveClass("ioc-unassessed");
  });

  it("tells a board's theory and confidence in its tooltip", () => {
    draw();

    expect(nodeOf(b1).querySelector(":scope > title")?.textContent).toBe(`#1 ${b1.title}\nTheory (high): ${b1.theory}`);
    expect(nodeOf(b3).querySelector(":scope > title")?.textContent).toBe(`#3 ${b3.title}`);
  });

  it.each([
    [
      "an open campaign, collapsed",
      recordedChart(),
      "likely · collapsed",
      "A collapsed group. Double-click to expand it.",
    ],
    [
      "a closed campaign",
      withClosedCampaign(recordedChart()),
      "likely · closed",
      "A closed campaign. Reopen it to expand it.",
    ],
  ])("draws %s as one node", (_case, chart, status, tooltip) => {
    const g = namedGroup(chart);
    draw({ chart, settings: { collapsed: new Set([g.id]) } });

    const node = titled(tooltip);

    expect(node).toHaveTextContent("3 boards · 3 shared observables");
    expect(node).toHaveTextContent(status);
  });

  /** The recorded chart with its campaign cut down to one board and one shared observable. */
  function campaignOfOne(): ChartData {
    const chart = recordedChart();
    const g = namedGroup(chart);
    const one = { ...g, board_ids: g.board_ids.slice(0, 1), observable_ids: g.observable_ids.slice(0, 1) };
    return { ...chart, groups: chart.groups.map((x) => (x.id === g.id ? one : x)) };
  }

  it("counts one board and one shared observable in the singular, collapsed (regression: '1 boards')", () => {
    const chart = campaignOfOne();

    draw({ chart, settings: { collapsed: new Set([namedGroup(chart).id]) } });

    expect(titled("A collapsed group. Double-click to expand it.")).toHaveTextContent("1 board · 1 shared observable");
  });

  it("counts one board in the singular in an expanded group's label (regression: '1 boards')", () => {
    draw({ chart: campaignOfOne() });

    const metas = [...document.querySelectorAll("text.meta")].map((t) => t.textContent);
    expect(metas).toContainEqual(expect.stringMatching(/ · 1 board$/));
  });

  it("says when new boards joined a closed campaign", () => {
    const chart = withClosedCampaign(recordedChart());
    const g = namedGroup(chart);
    chart.groups = chart.groups.map((x) => (x.id === g.id ? { ...x, new_since_closed: [b5.id] } : x));

    draw({ chart, settings: { scope: "working" } });

    expect(titled("A closed campaign. Reopen it to expand it.")).toHaveTextContent("closed · new boards joined");
  });

  it("names an unnamed group's collapsed node as such", () => {
    const g = data.groups.find((x) => !x.campaign_id)!;

    draw({ settings: { collapsed: new Set([g.id]) } });

    expect(titled("A collapsed group. Double-click to expand it.")).toHaveTextContent("Unnamed group");
  });
});

describe("selecting on the canvas", () => {
  it.each(["Enter", " "])("selects a node with %j", (key) => {
    const { cb } = draw();

    fireEvent.keyDown(nodeOf(b3), { key });

    expect(cb.onSelect).toHaveBeenCalledWith({ kind: "board", id: b3.id });
  });

  it("ignores other keys on a node", () => {
    const { cb } = draw();

    fireEvent.keyDown(nodeOf(b3), { key: "a" });

    expect(cb.onSelect).not.toHaveBeenCalled();
  });

  it("selects a suggested link; another line is background, so a click on it clears the selection", () => {
    const { cb } = draw({ settings: { showSuggestions: true } });
    const sugg = suggestionFor(data, b5.id);

    fireEvent.click(titled(sugg.reason));
    fireEvent.click(document.querySelector("line.lc-edge.obs")!);

    expect(cb.onSelect.mock.calls).toEqual([[{ kind: "suggestion", id: sugg.id }], [null]]);
  });

  it.each([
    ["inside a group's outline", "path.lc-hull"],
    ["on the shelf", "g.lc-shelf rect"],
  ])(
    "clears the selection on a click %s, which is background (regression: only the bare svg did)",
    (_case, selector) => {
      const loose = recordedChart();
      loose.boards.push({ ...b5, id: "inv_loose_a", number: 6 });
      const { cb } = draw({ chart: loose });

      fireEvent.click(document.querySelector(selector)!);

      expect(cb.onSelect).toHaveBeenCalledWith(null);
    },
  );

  it("selects a group from its label, with a click or Enter", () => {
    const { cb } = draw();
    const label = document.querySelector("g.lc-glabel")!;

    fireEvent.click(label);
    fireEvent.keyDown(label, { key: "Enter" });
    fireEvent.keyDown(label, { key: "Tab" });

    expect(cb.onSelect.mock.calls).toEqual([
      [{ kind: "group", id: namedGroup(data).id }],
      [{ kind: "group", id: namedGroup(data).id }],
    ]);
  });

  it("opens the questions from a badge, with a click or Enter", () => {
    const { cb } = draw();
    const badge = titled("Questions answered");

    fireEvent.click(badge);
    fireEvent.keyDown(badge, { key: "Enter" });

    expect(cb.onQuestions.mock.calls).toEqual([
      [`observable:${obsByValue(data, "192.0.2.200").id}`],
      [`observable:${obsByValue(data, "192.0.2.200").id}`],
    ]);
  });

  it("asks to expand a collapsed group on double-click", () => {
    const g = namedGroup(data);
    const { cb } = draw({ settings: { collapsed: new Set([g.id]) } });

    fireEvent.dblClick(titled("A collapsed group. Double-click to expand it."));

    expect(cb.onExpand).toHaveBeenCalledWith(g.id);
  });

  it("marks the selection and dims what is not next to it", () => {
    const { c } = draw();

    c.setSelected({ kind: "board", id: b3.id });

    expect(nodeOf(b3)).toHaveClass("sel");
    expect(nodeOf(boardNo(data, 4))).toHaveClass("dim");
    expect(titled(`ip 192.0.2.200\nNot assessed · on 1 board`)).not.toHaveClass("dim");
  });

  it("marks a selected group's label", () => {
    const { c } = draw();

    c.setSelected({ kind: "group", id: namedGroup(data).id });

    expect(document.querySelector("g.lc-glabel")).toHaveClass("sel");
    expect(nodeOf(b3)).toHaveClass("dim");
  });

  it("dims what the search does not match, and nothing once it is cleared", () => {
    const { c } = draw();

    c.setMatches(new Set([b3.id]));
    expect(nodeOf(b1)).toHaveClass("dim");
    c.setMatches(null);

    expect(nodeOf(b1)).not.toHaveClass("dim");
  });

  it("says on a collapsed group's card how many search matches are folded into it", () => {
    const g = namedGroup(data);
    const { c } = draw({ settings: { collapsed: new Set([g.id]) } });
    const card = (): Element => titled("A collapsed group. Double-click to expand it.").parentElement!;

    c.setMatches(new Set([g.id]), new Map([[g.id, 2]]));
    expect(card().querySelector("text.found")?.textContent).toBe("2 found inside");
    expect(card()).not.toHaveClass("dim");

    c.setMatches(null);
    expect(card().querySelector("text.found")?.textContent).toBe("");
  });
});

describe("the camera", () => {
  it("fits every node into its box once the box has a size", () => {
    const { c } = draw({ host: sizedHost() });

    expect(viewport(c).getAttribute("transform")).toMatch(/^translate\(.+\) scale\(.+\)$/);
    expect(scaleOf(c)).toBeLessThanOrEqual(CAMERA.maxScale * CAMERA.fill);
  });

  it("fits nothing while its box has no size", () => {
    const { c } = draw();

    expect(viewport(c).getAttribute("transform")).toBeNull();
  });

  it("fits once the box gets a size, and only the first time", () => {
    let resized = (): void => undefined;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(cb: () => void) {
          resized = cb;
        }
        observe = (): undefined => undefined;
        disconnect = (): undefined => undefined;
      },
    );
    const host = document.createElement("div");
    const { c } = draw({ host });

    host.getBoundingClientRect = () => DOMRect.fromRect({ width: 800, height: 600 });
    resized();
    const fitted = viewport(c).getAttribute("transform");
    c.zoomBy(2);
    resized();

    expect(fitted).not.toBeNull();
    expect(viewport(c).getAttribute("transform")).not.toBe(fitted);
  });

  it("animates Fit everything to where an immediate fit puts the chart", () => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
    const { c } = draw({ host: sizedHost() });
    const fitted = viewport(c).getAttribute("transform");
    c.zoomBy(2);

    c.fit(true);
    vi.advanceTimersByTime(CAMERA.durationMs / 3);
    const midway = viewport(c).getAttribute("transform");
    vi.advanceTimersByTime(CAMERA.durationMs);

    expect(midway).not.toBe(fitted);
    expect(numbersIn(viewport(c).getAttribute("transform")).map((v) => v.toFixed(3))).toEqual(
      numbersIn(fitted).map((v) => v.toFixed(3)),
    );
  });

  it("keeps room for the banners above the chart however far out the fit is", () => {
    const many = recordedChart();
    many.boards.push(...Array.from({ length: 120 }, (_, i) => ({ ...b5, id: `inv_many_${i}`, number: 10 + i })));
    const { c } = draw({ host: sizedHost(), chart: many });

    const [, y, k] = numbersIn(viewport(c).getAttribute("transform")) as [number, number, number];
    const tops = [...document.querySelectorAll("g.lc-node")].map((g) => numbersIn(g.getAttribute("transform"))[1]!);
    expect(k).toBeLessThan(ZOOM.overviewBelow);
    expect(y + k * Math.min(...tops)).toBeGreaterThanOrEqual(CAMERA.marginTop);
  });

  it(
    "zooms out a step from a fit further out than the usual limit (regression: it jumped in to 20%)",
    MANY_BOARDS,
    () => {
      vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
      const many = recordedChart();
      many.boards.push(...Array.from({ length: 400 }, (_, i) => ({ ...b5, id: `inv_many_${i}`, number: 10 + i })));
      const { c } = draw({ host: sizedHost(), chart: many });
      c.svg.getBoundingClientRect = () => DOMRect.fromRect({ width: 800, height: 600 });
      const fitted = scaleOf(c);

      clickRapidly(c.svg, 2, { clientX: 400, clientY: 300, shiftKey: true });
      vi.advanceTimersByTime(CAMERA.stepMs * 2);

      expect(fitted).toBeLessThan(ZOOM.min);
      expect(scaleOf(c)).toBeCloseTo(fitted, 5); // the fit is as far out as it goes: no jump in
      c.zoomBy(1 / ZOOM.step);
      expect(scaleOf(c)).toBeCloseTo(fitted, 5);
    },
  );

  it("stops a camera move when the person wheels, rather than undoing the wheel frame by frame", () => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
    const { c } = draw({ host: sizedHost() });
    c.svg.getBoundingClientRect = () => DOMRect.fromRect({ width: 800, height: 600 });
    const k0 = scaleOf(c);

    clickRapidly(c.svg, 2, { clientX: 300, clientY: 200 }); // a step in, under way
    fireEvent.wheel(c.svg, { deltaY: 200, clientX: 300, clientY: 200 }); // and a wheel out
    vi.advanceTimersByTime(CAMERA.stepMs * 2);

    expect(scaleOf(c)).toBeLessThan(k0);
  });

  it("adds a zoom button's step to where a move under way is heading (regression: the move undid it)", () => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
    const { c } = draw({ host: sizedHost() });
    c.svg.getBoundingClientRect = () => DOMRect.fromRect({ width: 800, height: 600 });
    const k0 = scaleOf(c);

    clickRapidly(c.svg, 2, { clientX: 300, clientY: 200 });
    c.zoomBy(ZOOM.step);
    vi.advanceTimersByTime(CAMERA.stepMs * 2);

    expect(scaleOf(c)).toBeCloseTo(k0 * ZOOM.step * ZOOM.step, 5);
  });

  it(
    "lets the zoom limit rise again when a later fit needs less (regression: it only ever went down)",
    MANY_BOARDS,
    () => {
      const many = recordedChart();
      many.boards.push(...Array.from({ length: 400 }, (_, i) => ({ ...b5, id: `inv_many_${i}`, number: 10 + i })));
      const { c } = draw({ host: sizedHost(), chart: many });
      expect(scaleOf(c)).toBeLessThan(ZOOM.min);

      c.setView(buildView(recordedChart(), { ...everything, showSuggestions: false }), {}, false);
      c.fit(false);
      c.zoomBy(0.01);

      expect(scaleOf(c)).toBeCloseTo(ZOOM.min, 5);
    },
  );

  it("fits a box too small for its margins at a usable size (regression: it drew a dot)", () => {
    const { c } = draw({ host: sizedHost(160, 110) });

    // half the box for the chart: a small scale, but ten times what a 1-pixel box gave
    expect(scaleOf(c)).toBeGreaterThan(0.02);
  });

  it("with focus, takes the keyboard focus to what it goes to once the camera is still", () => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
    const { c } = draw({ host: sizedHost() });
    const board = nodeOf(b3);

    expect(c.centerOn(b3.id, true)).toBe(true);
    expect(document.activeElement).not.toBe(board);
    vi.advanceTimersByTime(CAMERA.durationMs * 2);

    expect(document.activeElement).toBe(board);
  });

  it("hides small text when zoomed far out", () => {
    const { c } = draw();

    c.zoomBy(ZOOM.farBelow - 0.1);

    expect(c.svg).toHaveClass("far");
  });

  it("zooms a step in where a double-click on the background lands, and a step out with Shift", () => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
    const { c } = draw({ host: sizedHost() });
    c.svg.getBoundingClientRect = () => DOMRect.fromRect({ width: 800, height: 600 });
    const [x0, y0, k0] = numbersIn(viewport(c).getAttribute("transform")) as [number, number, number];
    const at = { clientX: 200, clientY: 150 };

    clickRapidly(c.svg, 2, at);
    vi.advanceTimersByTime(CAMERA.stepMs * 2);
    const [x1, y1, k1] = numbersIn(viewport(c).getAttribute("transform")) as [number, number, number];
    clickRapidly(c.svg, 2, { ...at, shiftKey: true });
    vi.advanceTimersByTime(CAMERA.stepMs * 2);

    expect(k1).toBeCloseTo(k0 * ZOOM.step, 5);
    // the point under the pointer stays where it was
    expect((at.clientX - x1) / k1).toBeCloseTo((at.clientX - x0) / k0, 5);
    expect((at.clientY - y1) / k1).toBeCloseTo((at.clientY - y0) / k0, 5);
    expect(numbersIn(viewport(c).getAttribute("transform"))[2]).toBeCloseTo(k0, 5);
  });

  it.each([
    ["in", {}, 3],
    ["out", { shiftKey: true }, -3],
  ])(
    "keeps zooming %s a step for each further click in quick succession, from where it is heading",
    (_case, keys, steps) => {
      vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
      const { c } = draw({ host: sizedHost() });
      c.svg.getBoundingClientRect = () => DOMRect.fromRect({ width: 800, height: 600 });
      c.zoomBy(1 / scaleOf(c)); // at 100%, with room to zoom either way
      const k0 = scaleOf(c);

      // four clicks before any step has finished animating
      clickRapidly(c.svg, 4, { clientX: 300, clientY: 200, ...keys });
      vi.advanceTimersByTime(CAMERA.stepMs * 2);

      expect(scaleOf(c)).toBeCloseTo(k0 * ZOOM.step ** steps, 5);
    },
  );

  it("keeps adding steps when clicks are held as long as a hand holds them, and the hand moves a pixel (regression: the frames drawn meanwhile stopped the step)", () => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
    const { c } = draw({ host: sizedHost() });
    c.svg.getBoundingClientRect = () => DOMRect.fromRect({ width: 800, height: 600 });
    c.zoomBy(1 / scaleOf(c));
    const k0 = scaleOf(c);
    let jitter = 0;

    clickRapidly(c.svg, 4, {
      clientX: 300,
      clientY: 200,
      whileHeld: () => {
        vi.advanceTimersByTime(CAMERA.stepMs / 4);
        jitter = 1 - jitter;
        fireEvent.mouseMove(window, { clientX: 300 + jitter, clientY: 200 });
        vi.advanceTimersByTime(CAMERA.stepMs / 4);
      },
    });
    vi.advanceTimersByTime(CAMERA.stepMs * 2);

    expect(scaleOf(c)).toBeCloseTo(k0 * ZOOM.step ** 3, 5);
  });

  it("stops a step when the background is dragged during it", () => {
    // timeouts too: d3 blocks the click a drag ends with until the next task, which the clock below runs
    vi.useFakeTimers({
      toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance", "setTimeout", "clearTimeout"],
    });
    const { c } = draw({ host: sizedHost() });
    c.svg.getBoundingClientRect = () => DOMRect.fromRect({ width: 800, height: 600 });
    c.zoomBy(1 / scaleOf(c));
    const k0 = scaleOf(c);

    clickRapidly(c.svg, 2, { clientX: 300, clientY: 200 }); // a step in, under way
    vi.advanceTimersByTime(CAMERA.stepMs / 4);
    drag(c.svg, { x: 300, y: 200 }, { x: 360, y: 200 });
    const mid = scaleOf(c);
    vi.advanceTimersByTime(CAMERA.stepMs * 2);

    expect(scaleOf(c)).toBeCloseTo(mid, 5);
    expect(scaleOf(c)).toBeLessThan(k0 * ZOOM.step);
  });

  it("does not zoom on a single click on the background", () => {
    const { c } = draw({ host: sizedHost() });
    const before = viewport(c).getAttribute("transform");

    clickRapidly(c.svg, 1, { clientX: 300, clientY: 200 });

    expect(viewport(c).getAttribute("transform")).toBe(before);
  });

  it("zooms on a double-click inside a group's outline, which is background", () => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
    const { c } = draw({ host: sizedHost() });
    const k0 = scaleOf(c);

    clickRapidly(c.svg.querySelector("path.lc-hull")!, 2, { clientX: 300, clientY: 300 });
    vi.advanceTimersByTime(CAMERA.stepMs * 2);

    expect(scaleOf(c)).toBeCloseTo(k0 * ZOOM.step, 5);
  });

  it.each([
    ["a board", () => nodeOf(b3)],
    ["a group's label", () => document.querySelector("g.lc-glabel")!],
    ["a question badge", () => document.querySelector("g.lc-qb")!],
  ])("leaves the zoom alone on a double-click on %s", (_case, target) => {
    const { c } = draw({ host: sizedHost() });
    const before = viewport(c).getAttribute("transform");

    clickRapidly(target(), 2);

    expect(viewport(c).getAttribute("transform")).toBe(before);
  });

  it("goes to a node at a scale its text can be read at", () => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
    const { c } = draw({ host: sizedHost() });
    c.zoomBy(0.3);

    expect(c.centerOn(b3.id)).toBe(true);
    vi.advanceTimersByTime(CAMERA.durationMs * 2);

    const [x, y, k] = numbersIn(viewport(c).getAttribute("transform")) as [number, number, number];
    const [nx, ny] = numbersIn(nodeOf(b3).getAttribute("transform")) as [number, number];
    expect(k).toBeGreaterThanOrEqual(CAMERA.revealScale);
    // the node's drawn position is rounded to a tenth
    expect(x + k * nx).toBeCloseTo(400, 0);
    expect(y + k * ny).toBeCloseTo(300, 0);
    expect(c.centerOn("inv_not_drawn")).toBe(false);
  });

  it("frames all of an expanded group when going to it", () => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
    const g = namedGroup(data);
    const { c } = draw({ host: sizedHost() });
    c.zoomBy(3);

    expect(c.centerOn(g.id)).toBe(true);
    vi.advanceTimersByTime(CAMERA.durationMs * 2);

    const [x, y, k] = numbersIn(viewport(c).getAttribute("transform")) as [number, number, number];
    for (const id of g.board_ids) {
      const b = data.boards.find((d) => d.id === id)!;
      const [nx, ny] = numbersIn(nodeOf(b).getAttribute("transform")) as [number, number];
      expect(x + k * nx).toBeGreaterThan(0);
      expect(x + k * nx).toBeLessThan(800);
      expect(y + k * ny).toBeGreaterThan(0);
      expect(y + k * ny).toBeLessThan(600);
    }
  });
});

describe("the overview, zoomed far out", () => {
  const olabels = (c: LinkChart): Element[] => [...c.svg.querySelectorAll("g.lc-olabel:not(.hidden)")];
  const campaign = data.campaigns[0]!;
  const campaignLabel = `Group: ${campaign.name}, likely · ${campaign.threat_actor!.name}? · 3 boards`;

  it("names each group at screen size, and nothing at reading zoom", () => {
    const { c } = draw({ host: sizedHost() });
    c.zoomBy(1 / scaleOf(c));
    expect(c.svg.querySelector(".lc-overview")).not.toHaveClass("on");

    c.zoomBy(ZOOM.overviewBelow / scaleOf(c) - 0.01);

    expect(c.svg).toHaveClass("overview");
    expect(c.svg.querySelector(".lc-overview")).toHaveClass("on");
    expect(olabels(c).map((l) => l.getAttribute("aria-label"))).toEqual([
      campaignLabel,
      "Group: Unnamed group, 2 boards",
    ]);
  });

  it("shows the larger group's name where two would overlap", () => {
    const everyone = [...data.boards.map((b) => b.id), ...data.observables.map((o) => o.id)];
    const { c } = draw({ host: sizedHost(), pins: Object.fromEntries(everyone.map((id) => [id, { x: 0, y: 0 }])) });

    c.zoomBy(ZOOM.overviewBelow / scaleOf(c) - 0.01);

    expect(olabels(c).map((l) => l.getAttribute("aria-label"))).toEqual([campaignLabel]);
  });

  it("goes to a group from its overview label, with a click or Enter", () => {
    const { c, cb } = draw({ host: sizedHost() });
    c.zoomBy(ZOOM.overviewBelow / scaleOf(c) - 0.01);

    fireEvent.click(olabels(c)[0]!);
    fireEvent.keyDown(olabels(c)[1]!, { key: "Enter" });

    // a key takes the keyboard focus along (it would otherwise be lost as the overview hides)
    expect(cb.onGoTo.mock.calls).toEqual([
      [{ kind: "group", id: namedGroup(data).id }, false],
      [{ kind: "group", id: unnamedGroup(data).id }, true],
    ]);
  });
});

describe("the shelf", () => {
  it("frames what connects to nothing, and says how much sits on it", () => {
    const loose = recordedChart();
    loose.boards.push({ ...b5, id: "inv_loose_a", number: 6 }, { ...b5, id: "inv_loose_b", number: 7 });

    draw({ chart: loose });

    expect(document.querySelector("g.lc-shelf text.name")?.textContent).toBe("Not connected yet");
    expect(document.querySelector("g.lc-shelf text.meta")?.textContent).toBe("2 boards");
  });

  it("is not drawn when everything connects", () => {
    draw();

    expect(document.querySelector("g.lc-shelf")).toBeNull();
  });
});
