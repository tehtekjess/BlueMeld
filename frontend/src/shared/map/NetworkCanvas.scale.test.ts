// The map at the scale test's size (2,000 systems, 600 lines, 800 edges): what each of its speed-ups does, pinned by
// counting the changes the page sees. Measured in jsdom on this map: a drag move redrew the whole layout, 45 to 60 ms
// a move (80 ms in a browser), and now changes only what moved, about 0.04 ms; highlighting 1,200 search matches
// redrew every system, 50 to 70 ms (330 ms in a browser), and clearing them as long; each now takes about 4 ms.
import { afterEach, describe, expect, it } from "vitest";
import { fireEvent } from "@testing-library/react";
import type { MapData } from "../types";
import mapLinesCss from "./map-lines.css?raw";
import mapTilesCss from "./map-tiles.css?raw";
import mapCanvasCss from "./map-canvas.css?raw";
import { mountCanvas } from "./canvasTestKit";
import { subnetTileRect } from "./canvasLayout";
import { shortLabel, SUBNET_TILE } from "./canvasModel";
import { generatedMap, systemId, type ScaleSize } from "./scaleTestKit";
import { subnetLabel } from "./subnetTiles";

const data: MapData = generatedMap();
const lines = data.lines ?? [];
const MATCHES = 1200;
/** Each test draws the whole map: about a second in jsdom, and several times that with coverage on. */
const DRAWS_THE_MAP = { timeout: 30_000 };

/** A mouse event from this window (d3 listens on the view for the rest of a drag). */
function mouse(type: string, [clientX, clientY]: readonly [number, number]) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY });
  Object.defineProperty(event, "view", { value: window });
  return event;
}

/** The generated map on a map people arrange, with every line shown. */
function drawn() {
  const m = mountCanvas({ draggable: true });
  m.canvas.setData(data);
  m.canvas.setLines(lines, { ttp: true, events: true });
  return m;
}

/** What the page sees change while `act` runs. */
function changes(root: Node, act: () => void): MutationRecord[] {
  const watch = new MutationObserver(() => undefined);
  watch.observe(root, { subtree: true, attributes: true, childList: true });
  act();
  const records = watch.takeRecords();
  watch.disconnect();
  return records;
}

const touches = (id: string) => (x: { from: string | null; to: string | null }) => x.from === id || x.to === id;

/** A blue system with both lines and edges to it. */
const busy = data.nodes.find((n) => n.band === "blue" && lines.some(touches(n.id)) && data.edges.some(touches(n.id)))!;

afterEach(async () => {
  document.body.replaceChildren();
  await new Promise((done) => setTimeout(done, 0));
});

describe("at 2,000 systems", DRAWS_THE_MAP, () => {
  it("draws every system, line and edge", () => {
    const { host } = drawn();

    expect(host.querySelectorAll(".nm-node")).toHaveLength(2000);
    expect(host.querySelectorAll(".nm-line")).toHaveLength(lines.length);
    expect(host.querySelectorAll("path.nm-edge, path.nm-static")).toHaveLength(data.edges.length);
  });

  it("changes only what a drag moved on each move: the system, its tile, its lines and its edges", () => {
    const { host } = drawn();
    const g = host.querySelector(`[data-id="${busy.id}"]`)!;
    const tile = host.querySelector(`.nm-tile[data-subnet="${busy.subnet_id}"]`)!;
    fireEvent(g, mouse("mousedown", [0, 0]));

    const records = changes(host, () => fireEvent(window, mouse("mousemove", [4000, 2000])));
    fireEvent(window, mouse("mouseup", [4000, 2000]));

    const changed = new Set(records.map((r) => r.target as Element));
    const drawnAgain = records.filter((r) => r.type === "childList");
    const shapes = [...changed].filter((e) => e.closest(".nm-lines, .nm-edges, .nm-static"));
    const others = [...changed].filter((e) => e !== g && !tile.contains(e) && !shapes.includes(e));
    expect(drawnAgain).toEqual([]);
    expect(others).toEqual([]);
    expect(shapes).toHaveLength(lines.filter(touches(busy.id)).length + data.edges.filter(touches(busy.id)).length);
  });

  it("marks the search's matches in one pass: a class on the map, and one on each match", () => {
    const { canvas, host } = drawn();
    const ids = data.nodes.slice(0, MATCHES).map((n) => n.id);

    const records = changes(host, () => canvas.highlight(ids));

    expect(records.every((r) => r.type === "attributes" && r.attributeName === "class")).toBe(true);
    expect(new Set(records.map((r) => r.target)).size).toBe(MATCHES + 1);
    expect(host.querySelectorAll(".nm-node.hl")).toHaveLength(MATCHES);
    expect(canvas.root).toHaveClass("nm-has-hl");
  });

  it("clears the search the same way, touching only the systems it had marked", () => {
    const { canvas, host } = drawn();
    canvas.highlight(data.nodes.slice(0, MATCHES).map((n) => n.id));

    const records = changes(host, () => canvas.highlight([]));

    expect(new Set(records.map((r) => r.target)).size).toBe(MATCHES + 1);
    expect(host.querySelectorAll(".nm-node.hl")).toHaveLength(0);
    expect(canvas.root).not.toHaveClass("nm-has-hl");
  });

  it("moves the highlight to a new search touching only the systems whose mark changes", () => {
    const { canvas, host } = drawn();
    canvas.highlight([systemId(1), systemId(2), systemId(3)]);

    const records = changes(host, () => canvas.highlight([systemId(2), systemId(3), systemId(4)]));

    expect(records.map((r) => (r.target as Element).getAttribute("data-id")).sort()).toEqual([
      systemId(1),
      systemId(4),
    ]);
  });

  it("selects and deselects touching only the systems whose mark changes", () => {
    const { canvas, host } = drawn();
    canvas.setSelected([systemId(1), systemId(2)]);

    const records = changes(host, () => canvas.setSelected([systemId(2), systemId(3)]));

    expect(records.map((r) => (r.target as Element).getAttribute("data-id")).sort()).toEqual([
      systemId(1),
      systemId(3),
    ]);
  });
});

describe("collapsed subnets at scale", DRAWS_THE_MAP, () => {
  interface Box {
    x0: number;
    y0: number;
    x1: number;
    y1: number;
  }

  /** Each drawn summary's box, in world units. */
  function summaryBoxes(host: HTMLElement): Box[] {
    return [...host.querySelectorAll(".nm-summary")].map((g) => {
      const [cx, cy] = /translate\(([-\d.]+),([-\d.]+)\)/.exec(g.getAttribute("transform")!)!.slice(1).map(Number);
      const r = g.querySelector(".nm-summary-box")!;
      const [x, y, w, h] = ["x", "y", "width", "height"].map((a) => Number(r.getAttribute(a)));
      return { x0: cx! + x!, y0: cy! + y!, x1: cx! + x! + w!, y1: cy! + y! + h! };
    });
  }

  /** The tile of each subnet with systems, as the map would draw it expanded. */
  function tileBoxes(map: MapData): Box[] {
    const used = map.subnets.filter((s) => map.nodes.some((n) => n.subnet_id === s.id));
    return used.map((s) => {
      const members = map.nodes.filter((n) => n.subnet_id === s.id);
      const t = subnetTileRect(members, shortLabel(subnetLabel(s), SUBNET_TILE.labelMaxChars), map.world!);
      return { x0: t.x, y0: t.y, x1: t.x + t.width, y1: t.y + t.height };
    });
  }

  const overlap = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
  const inside = (a: Box, b: Box) =>
    a.x0 >= b.x0 - 1e-6 && a.x1 <= b.x1 + 1e-6 && a.y0 >= b.y0 - 1e-6 && a.y1 <= b.y1 + 1e-6;

  it.each<[string, ScaleSize]>([
    ["250 systems in 15 subnets", { systems: 250, subnets: 15, lines: 100, edges: 100 }],
    ["250 systems in 120 small subnets", { systems: 250, subnets: 120, lines: 100, edges: 100 }],
    ["1,000 systems in 60 subnets", { systems: 1000, subnets: 60, lines: 300, edges: 300 }],
    ["2,000 systems in 120 subnets", { systems: 2000, subnets: 120, lines: 600, edges: 800 }],
  ])("keeps every summary inside its tile, so no two overlap: %s", (_case, size) => {
    const map = generatedMap(size);
    const { canvas, host } = mountCanvas({ draggable: true });
    canvas.setData(map);

    canvas.setCollapsed(map.subnets.map((s) => s.id));

    const summaries = summaryBoxes(host);
    const tiles = tileBoxes(map);
    expect(summaries).toHaveLength(tiles.length);
    expect(summaries.every((b, i) => inside(b, tiles[i]!))).toBe(true);
    expect(summaries.filter((a, i) => summaries.some((b, j) => j > i && overlap(a, b)))).toEqual([]);
  });
});

describe("level of detail", DRAWS_THE_MAP, () => {
  /** Every rule of these stylesheets that sets a filter (a shadow or a blur), by its selector. */
  function filterRules(css: string): string[] {
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, "");
    return [...rules.matchAll(/([^{}]+)\{[^}]*(?<![-\w])filter:[^}]*\}/g)].map((m) => m[1]!.trim());
  }

  it("draws shadows only while labels show (zoomed out far, the map drops them with the labels)", () => {
    const rules = [mapCanvasCss, mapLinesCss, mapTilesCss].flatMap(filterRules);

    expect(rules.length).toBeGreaterThan(0);
    expect(rules.every((selector) => selector.startsWith(".nm-root:not(.nm-far)"))).toBe(true);
  });

  /** Every rule of these stylesheets that sets `opacity` itself (not a stroke's or a fill's), by its selector. */
  function opacityRules(css: string): string[] {
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, "");
    return [...rules.matchAll(/([^{}]+)\{[^}]*(?<![-\w])opacity:[^}]*\}/g)].map((m) => m[1]!.trim());
  }

  it("fades edges, lines and halos by their stroke and fill, never with opacity, which makes each a layer of its own", () => {
    const rules = [mapCanvasCss, mapLinesCss, mapTilesCss].flatMap(opacityRules);

    expect(rules.length).toBeGreaterThan(0);
    expect(rules.filter((selector) => /\.nm-(static|edge|line|halo)\b/.test(selector))).toEqual([]);
  });
});
