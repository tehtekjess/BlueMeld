// Arranging the map by hand and collapsing subnets: dragging a whole subnet tile (by its label strip, its border or
// its summary), dragging every selected system together, and a collapsed subnet drawn as one summary node that the
// lines to its systems end at.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import type { MapData, MapLine, MapNode } from "../types";
import {
  badge,
  dragFrom,
  GROWN_WORLD,
  mountCanvas,
  mouse,
  recordedMap,
  recordedNode,
  stubPathGeometry,
} from "./canvasTestKit";
import type { CanvasOptions } from "./NetworkCanvas";
import { drawnTilePart } from "./canvasTiles";

const dc = recordedNode("DC-01");
const fs = recordedNode("FS-01");
const hr = recordedNode("WKS-HR-02");
const fin7 = recordedNode("WKS-FIN-07");
const financeSystems = ["WAP-FIN-01", "WKS-FIN-03", "WKS-FIN-07"].map(recordedNode);
const esx = recordedNode("ESX-01");
const servers = recordedMap.subnets.find((s) => s.id === dc.subnet_id)!;
const finance = recordedMap.subnets.find((s) => s.id === fin7.subnet_id)!;
const dmz = recordedMap.subnets.find((s) => s.id === esx.subnet_id)!;
const label = (s: { name: string; cidr: string }) => `${s.name} · ${s.cidr}`;
/** The recorded map's world: the smallest, 1600 by 1000. */
const W = 1600;
const H = 1000;
const lines = recordedMap.lines!;
const ttp = (key: string): MapLine => lines.find((l) => l.layer === "ttp" && l.key === key)!;
/** A world coordinate as the canvas reports it: a share of the world, to a millionth. */
const share = (v: number) => Math.round(v * 1e6) / 1e6;
/** Where a recorded system is reported after moving `dx`, `dy` world units. */
const movedBy = (n: MapNode, dx: number, dy: number): [number, number] => [share(n.x + dx / W), share(n.y + dy / H)];
/** A recorded system's badge transform after moving `dx`, `dy` world units. */
const badgeAt = (n: MapNode, dx: number, dy: number) =>
  `translate(${(n.x * W + dx).toFixed(1)},${(n.y * H + dy).toFixed(1)})`;

/** The recorded map on a map people arrange. */
function arranged(opts: CanvasOptions = {}, data: MapData = recordedMap) {
  const m = mountCanvas({ draggable: true, ...opts });
  m.canvas.setData(data);
  m.canvas.setLines(data.lines ?? [], { ttp: true, events: true });
  return m;
}

function tilePart(host: HTMLElement, subnetId: string, part: "strip" | "edge" | "toggle"): Element {
  return host.querySelector(`.nm-tile[data-subnet="${subnetId}"] .nm-tile-${part}`)!;
}

/** Where every reported system went, by label. */
function reported(onNodeDragEnd: ReturnType<typeof vi.fn>): Record<string, [number, number]> {
  const [moved] = onNodeDragEnd.mock.lastCall as [{ node_id: string; x: number; y: number }[]];
  const byId = new Map(recordedMap.nodes.map((n) => [n.id, n.label]));
  return Object.fromEntries(moved.map((m): [string, [number, number]] => [byId.get(m.node_id) ?? "", [m.x, m.y]]));
}

/** A path's first point. */
function startOf(path: Element): [number, number] {
  const [x, y] = /^M([-\d.]+),([-\d.]+)/
    .exec(path.getAttribute("d") ?? "")!
    .slice(1)
    .map(Number);
  return [x!, y!];
}

/** A path's last point. */
function endOf(path: Element): [number, number] {
  const [x, y] = /([-\d.]+),([-\d.]+)$/
    .exec(path.getAttribute("d") ?? "")!
    .slice(1)
    .map(Number);
  return [x!, y!];
}

/** The title of the events lines from Finance to Servers, merged: WKS-FIN-07 to FS-01 and WKS-FIN-03 to DC-01. */
function financeToServers(): string {
  const kinds = (from: MapNode, to: MapNode) =>
    lines.find((l) => l.layer === "events" && l.from === from.id && l.to === to.id)!.kinds!;
  const merged = [...new Set([...kinds(fin7, fs), ...kinds(recordedNode("WKS-FIN-03"), dc)])].sort();
  return `2 events: ${merged.join(", ")}`;
}

/** The shape a line is drawn as, found by its title. */
const lineShape = (title: string) => screen.getAllByText(title, { selector: "title" })[0]!.parentElement!;
const titleOf = (l: MapLine) => `${l.key} ${l.attack_id} ${l.technique_name} · ${l.actor!.name}`;

beforeAll(stubPathGeometry);
afterEach(async () => {
  document.body.replaceChildren();
  // d3-drag swallows the click that ends a drag, until a timeout it sets on the window: let it run, so a drag in one
  // test never eats a click in the next.
  await new Promise((done) => setTimeout(done, 0));
});

describe("dragging a subnet tile", () => {
  it.each(["strip", "edge"] as const)(
    "moves every system of the tile by the same offset with its %s, reported in one go",
    (part) => {
      const onNodeDragEnd = vi.fn();
      const { host } = arranged({ onNodeDragEnd });

      dragFrom(tilePart(host, servers.id, part), [1300, 690], [1400, 740]);

      expect(onNodeDragEnd).toHaveBeenCalledTimes(1);
      expect(reported(onNodeDragEnd)).toEqual({ "DC-01": movedBy(dc, 100, 50), "FS-01": movedBy(fs, 100, 50) });
      expect(badge("DC-01")).toHaveAttribute("transform", badgeAt(dc, 100, 50));
    },
  );

  it("holds a tile back at the world's edge, so its systems keep their places in it", () => {
    const onNodeDragEnd = vi.fn();
    const { host } = arranged({ onNodeDragEnd });

    dragFrom(tilePart(host, servers.id, "strip"), [1300, 690], [1500, 690]);

    // FS-01 stops 1% in from the world's right edge, and DC-01 keeps its distance to it
    const room = (0.99 - fs.x) * W;
    expect(reported(onNodeDragEnd)).toEqual({ "DC-01": movedBy(dc, room, 0), "FS-01": [0.99, fs.y] });
  });

  it("holds a tile back at its band's column, so its systems stay in their space", () => {
    const onNodeDragEnd = vi.fn();
    const { host } = arranged({ onNodeDragEnd });

    dragFrom(tilePart(host, servers.id, "strip"), [1300, 690], [100, 690]);

    // blue space starts 1040 units in, and DC-01's badge (18) stays clear of grey; FS-01 keeps its distance to it
    const back = 1058 - dc.x * W;
    expect(reported(onNodeDragEnd)).toEqual({ "DC-01": [1058 / W, dc.y], "FS-01": movedBy(fs, back, 0) });
  });

  it("moves a guest with no subnet with its host's tile, where the layout places it", () => {
    const onNodeDragEnd = vi.fn();
    const web2 = recordedNode("WEB-02");
    const data = {
      ...recordedMap,
      nodes: recordedMap.nodes.map((n) => (n.id === web2.id ? { ...n, subnet_id: null } : n)),
    };
    const { host } = arranged({ onNodeDragEnd }, data);

    dragFrom(tilePart(host, dmz.id, "strip"), [1300, 100], [1300, 150]);

    expect(Object.keys(reported(onNodeDragEnd)).sort()).toEqual(["ESX-01", "MAIL-01", "VPN-GW", "WEB-01", "WEB-02"]);
  });

  it("moves the virtual machines in their host's frame with the tile", () => {
    const onNodeDragEnd = vi.fn();
    const { host } = arranged({ onNodeDragEnd });

    dragFrom(tilePart(host, dmz.id, "strip"), [1300, 100], [1300, 150]);

    expect(Object.keys(reported(onNodeDragEnd)).sort()).toEqual(["ESX-01", "MAIL-01", "VPN-GW", "WEB-01", "WEB-02"]);
    expect(screen.getByText("ESX-01 · 2 guests")).toHaveAttribute("y", String(esx.y * H + 50 - 32 - 4 + 11));
  });

  it("moves the tile itself along with its systems", () => {
    const { host } = arranged();
    const before = Number(host.querySelector(`.nm-tile[data-subnet="${servers.id}"] .nm-subnet`)!.getAttribute("x"));

    dragFrom(tilePart(host, servers.id, "strip"), [1300, 690], [1340, 690]);

    const after = Number(host.querySelector(`.nm-tile[data-subnet="${servers.id}"] .nm-subnet`)!.getAttribute("x"));
    expect(after - before).toBeCloseTo(40, 6);
  });

  it("keeps a dragged tile under the pointer when a live update draws the map mid-drag (regression: it saved the old places)", () => {
    const onNodeDragEnd = vi.fn();
    const { canvas, host } = arranged({ onNodeDragEnd });
    fireEvent(tilePart(host, servers.id, "strip"), mouse("mousedown", [1300, 690]));
    fireEvent(window, mouse("mousemove", [1400, 740]));

    canvas.setData(recordedMap);
    fireEvent(window, mouse("mouseup", [1400, 740]));

    expect(badge("DC-01")).toHaveAttribute("transform", badgeAt(dc, 100, 50));
    expect(reported(onNodeDragEnd)).toEqual({ "DC-01": movedBy(dc, 100, 50), "FS-01": movedBy(fs, 100, 50) });
  });

  describe("with a browser's pointer maths, the camera drawing a world unit as half a pixel", () => {
    /** What jsdom lacks: SVG points, and each element's screen transform (none once it is off the page, as in a
     * browser). */
    beforeEach(() => {
      Reflect.set(SVGSVGElement.prototype, "createSVGPoint", () => ({
        x: 0,
        y: 0,
        matrixTransform(m: DOMMatrix) {
          return { x: this.x * m.a + m.e, y: this.y * m.d + m.f };
        },
      }));
      Reflect.set(SVGElement.prototype, "getScreenCTM", function (this: SVGElement) {
        return this.isConnected ? { a: 0.5, d: 0.5, e: 0, f: 0, inverse: () => ({ a: 2, d: 2, e: 0, f: 0 }) } : null;
      });
    });

    afterEach(() => {
      Reflect.deleteProperty(SVGSVGElement.prototype, "createSVGPoint");
      Reflect.deleteProperty(SVGElement.prototype, "getScreenCTM");
    });

    it("keeps a dragged tile under the pointer as it moves on after a live update draws the map (regression: the tile jumped to the pointer's screen point)", () => {
      const onNodeDragEnd = vi.fn();
      const { canvas, host } = arranged({ onNodeDragEnd });
      fireEvent(tilePart(host, servers.id, "strip"), mouse("mousedown", [650, 345]));
      fireEvent(window, mouse("mousemove", [675, 345]));
      canvas.setData(recordedMap);

      fireEvent(window, mouse("mousemove", [700, 370]));
      fireEvent(window, mouse("mouseup", [700, 370]));

      expect(reported(onNodeDragEnd)).toEqual({ "DC-01": movedBy(dc, 100, 50), "FS-01": movedBy(fs, 100, 50) });
    });
  });

  it("saves nothing for a drag whose map a live update gives a new world (regression: it saved the old world's places in the new one)", () => {
    const onNodeDragEnd = vi.fn();
    const { canvas } = arranged({ onNodeDragEnd });
    fireEvent(badge("DC-01"), mouse("mousedown", [0, 0]));
    fireEvent(window, mouse("mousemove", [1300, 760]));

    canvas.setData({ ...recordedMap, world: GROWN_WORLD });
    fireEvent(window, mouse("mouseup", [1300, 760]));

    expect(onNodeDragEnd).not.toHaveBeenCalled();
  });

  it("puts a dragged system where a live update with a new world has it", () => {
    const { canvas } = arranged();
    fireEvent(badge("DC-01"), mouse("mousedown", [0, 0]));
    fireEvent(window, mouse("mousemove", [1300, 760]));

    canvas.setData({ ...recordedMap, world: GROWN_WORLD });

    const [x, y] = [dc.x * GROWN_WORLD.width, dc.y * GROWN_WORLD.height];
    expect(badge("DC-01")).toHaveAttribute("transform", `translate(${x.toFixed(1)},${y.toFixed(1)})`);
  });

  it("reports nothing for a press on a tile that never moved", () => {
    const onNodeDragEnd = vi.fn();
    const { host } = arranged({ onNodeDragEnd });

    fireEvent(tilePart(host, servers.id, "strip"), mouse("mousedown", [1300, 690]));
    fireEvent(window, mouse("mouseup", [1300, 690]));

    expect(onNodeDragEnd).not.toHaveBeenCalled();
  });

  it("gives a map nobody arranges no handles", () => {
    const m = mountCanvas();
    m.canvas.setData(recordedMap);

    expect(m.host.querySelector(".nm-tile-strip, .nm-tile-edge, .nm-tile-toggle")).toBeNull();
    expect(m.host.querySelectorAll(".nm-tile")).toHaveLength(recordedMap.subnets.length);
  });
});

describe("a subnet tile's menu and collapse button", () => {
  it.each([
    ["a right-click on its label strip", (t: Element) => fireEvent.contextMenu(t, { clientX: 5, clientY: 6 })],
    ["Enter on its label strip", (t: Element) => fireEvent.keyDown(t, { key: "Enter" })],
    ["Shift+F10 on its label strip", (t: Element) => fireEvent.keyDown(t, { key: "F10", shiftKey: true })],
  ])("opens with %s", (_case, open) => {
    const onTileMenu = vi.fn();
    const { host } = arranged({ onTileMenu });

    open(tilePart(host, servers.id, "strip"));

    expect(onTileMenu).toHaveBeenCalledWith(
      { subnetId: servers.id, band: "blue", label: label(servers), count: 2, collapsed: false },
      expect.objectContaining({ clientX: expect.any(Number) as number, clientY: expect.any(Number) as number }),
    );
  });

  it("names its label strip for screen readers, as a control that opens a menu", () => {
    arranged();

    expect(screen.getByRole("button", { name: `Subnet ${label(servers)}, 2 systems` })).toHaveAttribute(
      "aria-haspopup",
      "menu",
    );
  });

  it("keeps the keyboard focus on a tile's label strip when the map is drawn again (regression: a live update lost it)", () => {
    const { canvas, host } = arranged();
    (tilePart(host, servers.id, "strip") as SVGElement).focus();

    canvas.setData(recordedMap);

    expect(tilePart(host, servers.id, "strip")).toHaveFocus();
  });

  it.each(["strip", "toggle"] as const)(
    "moves the keyboard focus from a tile's %s to its summary when it collapses (regression: the focus was lost)",
    (part) => {
      const { canvas, host } = arranged();
      (tilePart(host, servers.id, part) as SVGElement).focus();

      canvas.setCollapsed([servers.id]);

      expect(screen.getByRole("button", { name: new RegExp(`^${servers.name}`) })).toHaveFocus();
    },
  );

  it("moves the keyboard focus from a summary to its tile's label strip when it expands (regression: the focus was lost)", () => {
    const { canvas, host } = arranged();
    canvas.setCollapsed([servers.id]);
    screen.getByRole("button", { name: new RegExp(`^${servers.name}`) }).focus();

    canvas.setCollapsed([]);

    expect(tilePart(host, servers.id, "strip")).toHaveFocus();
  });

  it.each([
    ["a click", (t: Element) => fireEvent.click(t)],
    ["Enter", (t: Element) => fireEvent.keyDown(t, { key: "Enter" })],
    ["Space", (t: Element) => fireEvent.keyDown(t, { key: " " })],
  ])("asks to collapse the tile with %s on its collapse button", (_case, press) => {
    const onTileToggle = vi.fn();
    arranged({ onTileToggle });

    press(screen.getByRole("button", { name: `Collapse ${label(servers)}` }));

    expect(onTileToggle).toHaveBeenCalledWith(expect.objectContaining({ subnetId: servers.id, collapsed: false }));
  });
});

describe("finding a tile's part as the map draws it now", () => {
  it("finds the label strip of a subnet's tile in the column asked for, when the subnet has tiles in two (regression: it found the first drawn)", () => {
    const dcInGrey = recordedMap.nodes.map((n) => (n.id === dc.id ? { ...n, band: "grey" as const, x: 0.5 } : n));
    const { host } = arranged({}, { ...recordedMap, nodes: dcInGrey });

    const strip = drawnTilePart(host, { subnetId: servers.id, band: "blue", collapsed: false });

    expect(strip?.closest(".nm-tile")).toHaveAttribute("data-band", "blue");
  });

  it("finds a collapsed tile's summary", () => {
    const { canvas, host } = arranged();
    canvas.setCollapsed([finance.id]);

    const summary = drawnTilePart(host, { subnetId: finance.id, band: fin7.band, collapsed: true });

    expect(summary).toBe(screen.getByRole("button", { name: new RegExp(`^${finance.name}`) }));
  });
});

describe("dragging selected systems", () => {
  it("moves every selected system together when one of them is dragged, reported in one go", () => {
    const onNodeDragEnd = vi.fn();
    const { canvas } = arranged({ onNodeDragEnd });
    canvas.setSelected([dc.id, hr.id]);

    dragFrom(badge("DC-01"), [0, 0], [1300, 760]);

    const [dx, dy] = [1300 - dc.x * W, 760 - dc.y * H];
    expect(reported(onNodeDragEnd)).toEqual({ "DC-01": [1300 / W, 760 / H], "WKS-HR-02": movedBy(hr, dx, dy) });
  });

  it("moves only the system dragged when it is not selected", () => {
    const onNodeDragEnd = vi.fn();
    const { canvas } = arranged({ onNodeDragEnd });
    canvas.setSelected([hr.id]);

    dragFrom(badge("DC-01"), [0, 0], [1300, 760]);

    expect(Object.keys(reported(onNodeDragEnd))).toEqual(["DC-01"]);
  });

  it("leaves a selected system inside a collapsed subnet where it is", () => {
    const onNodeDragEnd = vi.fn();
    const { canvas } = arranged({ onNodeDragEnd });
    canvas.setSelected([dc.id, fin7.id]);
    canvas.setCollapsed([finance.id]);

    dragFrom(badge("DC-01"), [0, 0], [1300, 760]);

    expect(Object.keys(reported(onNodeDragEnd))).toEqual(["DC-01"]);
  });
});

describe("collapsed subnets", () => {
  it("collapses nothing until told to (a replay never is)", () => {
    const { host } = arranged();

    expect(host.querySelector(".nm-summary")).toBeNull();
    expect(host.querySelectorAll(".nm-node.nm-hidden")).toHaveLength(0);
  });

  it("draws a collapsed subnet as one summary: its label, how many systems, and the states they are in", () => {
    const { canvas } = arranged();

    canvas.setCollapsed([finance.id]);

    const summary = screen.getByRole("button", { name: new RegExp(`^${finance.name}`) });
    expect(summary).toHaveAccessibleName(
      `${label(finance)}: 3 systems, 1 touched, 1 contained. Collapsed subnet; press Enter to expand it`,
    );
    expect(summary).toHaveTextContent(label(finance));
    expect(summary).toHaveTextContent("3 systems");
    expect(summary).toHaveTextContent("1 touched · 1 contained");
  });

  it.each([
    ["Finance workstations", "state-contained"],
    ["Servers", "state-compromised"],
    ["Network core", "state-untouched"],
  ])("colours %s's summary by its worst state", (name, cls) => {
    const { canvas, host } = arranged();
    const s = recordedMap.subnets.find((x) => x.name === name)!;

    canvas.setCollapsed([s.id]);

    expect(host.querySelector(".nm-summary")).toHaveClass(cls);
    expect(host.querySelector(".nm-summary")).not.toHaveTextContent("untouched");
  });

  it("hides a guest with no subnet with its host's collapsed subnet, and counts it in the summary", () => {
    const web2 = recordedNode("WEB-02");
    const data = {
      ...recordedMap,
      nodes: recordedMap.nodes.map((n) => (n.id === web2.id ? { ...n, subnet_id: null } : n)),
    };
    const { canvas } = arranged({}, data);

    canvas.setCollapsed([dmz.id]);

    expect(badge("WEB-02")).toHaveClass("nm-hidden");
    expect(screen.getByRole("button", { name: new RegExp(`^${dmz.name}`) })).toHaveTextContent("5 systems");
  });

  it("hides the collapsed subnet's systems, and no others", () => {
    const { canvas } = arranged();

    canvas.setCollapsed([finance.id]);

    expect(badge("WKS-FIN-07")).toHaveClass("nm-hidden");
    expect(badge("DC-01")).not.toHaveClass("nm-hidden");
  });

  it("shows a subnet's systems again, and no summary, once it is expanded", () => {
    const { canvas } = arranged();
    canvas.setCollapsed([finance.id]);

    canvas.setCollapsed([]);

    expect(badge("WKS-FIN-07")).not.toHaveClass("nm-hidden");
    expect(document.querySelector(".nm-summary")).toBeNull();
  });

  it("ends the lines to its systems at the summary's edge", () => {
    const { canvas } = arranged();

    canvas.setCollapsed([finance.id]);

    const [x, y] = startOf(lineShape(titleOf(ttp("BLUE1-T3"))));
    const centre = [(financeSystems[0]!.x + fin7.x) * 0.5 * W, fin7.y * H + 2];
    expect(Math.abs(x - centre[0]!)).toBeLessThan(150);
    expect(Math.abs(y - centre[1]!)).toBeLessThanOrEqual(32 + 4 + 0.1);
    expect(Math.hypot(x - centre[0]!, y - centre[1]!)).toBeGreaterThan(30);
  });

  describe('a "runs on" line between two subnets', () => {
    /** The recorded map with WEB-02, a guest of ESX-01 (in DMZ), moved into Servers, and MAIL-01 further down DMZ: so
     * neither tile's summary covers ESX-01's or WEB-02's badge. */
    const moved: Record<string, Partial<MapNode>> = {
      "WEB-02": { subnet_id: servers.id, x: 0.96, y: 0.725 },
      "MAIL-01": { y: 0.4 },
    };
    const guestInServers: MapData = {
      ...recordedMap,
      nodes: recordedMap.nodes.map((n) => ({ ...n, ...moved[n.label] })),
    };
    const runsOn = () => screen.getByText("WEB-02 runs on ESX-01", { selector: "title" }).parentElement!;

    /** Whether a point lies on a subnet's summary, or just outside it: a line's gap, and 2 units more where the curve
     * leaves the box a little off the straight line to the other end. */
    function onSummary(subnet: { name: string }, [x, y]: readonly number[]): boolean {
      const g = screen.getByRole("button", { name: new RegExp(`^${subnet.name}`) });
      const [cx, cy] = /translate\(([-\d.]+),([-\d.]+)\)/.exec(g.getAttribute("transform")!)!.slice(1).map(Number);
      const box = g.querySelector(".nm-summary-box")!;
      const reach = (attr: string) => Number(box.getAttribute(attr)) * 0.5 + 4 + 2;
      return Math.abs(x! - cx!) <= reach("width") && Math.abs(y! - cy!) <= reach("height");
    }

    it("ends at the summary of the collapsed subnet its host is in (regression: the line disappeared)", () => {
      const { canvas } = arranged({}, guestInServers);

      canvas.setCollapsed([dmz.id]);

      expect(onSummary(dmz, endOf(runsOn()))).toBe(true);
    });

    it("starts at the summary of the collapsed subnet its guest is in (regression: the line disappeared)", () => {
      const { canvas } = arranged({}, guestInServers);

      canvas.setCollapsed([servers.id]);

      expect(onSummary(servers, startOf(runsOn()))).toBe(true);
    });
  });

  it('draws no "runs on" line inside one collapsed subnet', () => {
    const farGuest: MapData = {
      ...recordedMap,
      nodes: recordedMap.nodes.map((n) => (n.label === "WEB-01" ? { ...n, x: 0.925, y: 0.4 } : n)),
    };
    const { canvas } = arranged({}, farGuest);
    expect(screen.getByText("WEB-01 runs on ESX-01", { selector: "title" })).toBeInTheDocument();

    canvas.setCollapsed([dmz.id]);

    expect(screen.queryByText("WEB-01 runs on ESX-01", { selector: "title" })).not.toBeInTheDocument();
  });

  it("rings the summary for a report with no known source to one of its systems", () => {
    const { canvas } = arranged();

    canvas.setCollapsed([finance.id]);

    expect(lineShape(titleOf(ttp("BLUE1-T2"))).tagName).toBe("rect");
  });

  it("merges the events lines between two collapsed subnets into one, adding up their events", () => {
    const { canvas } = arranged();

    canvas.setCollapsed([finance.id, servers.id]);

    expect(screen.getByText(financeToServers(), { selector: "title" })).toBeInTheDocument();
  });

  it("names the two collapsed subnets a merged events line joins when it is clicked (regression: it named the first line's systems)", () => {
    const onLineClick = vi.fn();
    const { canvas } = arranged({ onLineClick });
    canvas.setCollapsed([finance.id, servers.id]);

    fireEvent.click(screen.getByText(financeToServers(), { selector: "title" }).parentElement!);

    expect(onLineClick).toHaveBeenCalledWith(
      expect.objectContaining({ ends: [label(finance), label(servers)] }),
      expect.anything(),
    );
  });

  it("rings the systems a report inside one collapsed subnet affected elsewhere (regression: collapsing hid the rings)", () => {
    const inside: MapLine = { ...ttp("BLUE1-T9"), from: fin7.id, to: financeSystems[1]!.id, affected: [dc.id] };
    const { canvas, host } = arranged({}, { ...recordedMap, lines: [inside] });

    canvas.setCollapsed([finance.id]);

    expect(host.querySelectorAll(".nm-line-affected")).toHaveLength(1);
  });

  it("keeps one TTP report line per report between two collapsed subnets, fanned out", () => {
    const { canvas } = arranged();

    canvas.setCollapsed([finance.id, servers.id]);

    const t4 = lineShape(titleOf(ttp("BLUE1-T4"))).getAttribute("d");
    const t9 = lineShape(titleOf(ttp("BLUE1-T9"))).getAttribute("d");
    expect(t4).not.toBe(t9);
  });

  it("draws no edge inside one collapsed subnet", () => {
    const { canvas, host } = arranged();
    const trusts = () => host.querySelectorAll(".nm-static.kind-trust").length;
    expect(trusts()).toBe(1);

    canvas.setCollapsed([servers.id]);

    expect(trusts()).toBe(0);
  });

  it.each([
    ["a click", (t: Element) => fireEvent.click(t)],
    ["Enter", (t: Element) => fireEvent.keyDown(t, { key: "Enter" })],
  ])("asks to expand a summary on %s", (_case, press) => {
    const onTileToggle = vi.fn();
    const { canvas } = arranged({ onTileToggle });
    canvas.setCollapsed([finance.id]);

    press(screen.getByRole("button", { name: new RegExp(`^${finance.name}`) }));

    expect(onTileToggle).toHaveBeenCalledWith(expect.objectContaining({ subnetId: finance.id, collapsed: true }));
  });

  it("opens the tile's menu on a right-click on its summary", () => {
    const onTileMenu = vi.fn();
    const { canvas } = arranged({ onTileMenu });
    canvas.setCollapsed([finance.id]);

    fireEvent.contextMenu(screen.getByRole("button", { name: new RegExp(`^${finance.name}`) }));

    expect(onTileMenu).toHaveBeenCalledWith(expect.objectContaining({ subnetId: finance.id }), expect.anything());
  });

  it("moves its subnet's systems when the summary is dragged, not the summary as a system", () => {
    const onNodeDragEnd = vi.fn();
    const { canvas } = arranged({ onNodeDragEnd });
    canvas.setCollapsed([finance.id]);
    const summary = screen.getByRole("button", { name: new RegExp(`^${finance.name}`) });

    const middleX = (financeSystems[0]!.x + fin7.x) * 0.5 * W;
    dragFrom(summary, [middleX, fin7.y * H], [middleX, fin7.y * H + 100]);

    expect(reported(onNodeDragEnd)).toEqual(
      Object.fromEntries(financeSystems.map((n) => [n.label, movedBy(n, 0, 100)])),
    );
    // the middle of the tile it stands for: 40 units of pad around its systems, 4 more on top and 8 below
    expect(summary).toHaveAttribute("transform", `translate(${middleX},${fin7.y * H + 100 + (8 - 4) / 2})`);
  });

  it("moves nothing for a press on a summary that wobbles no further than a click (regression: a click to expand it saved its systems' places)", () => {
    const onNodeDragEnd = vi.fn();
    const { canvas } = arranged({ onNodeDragEnd });
    canvas.setCollapsed([finance.id]);

    dragFrom(screen.getByRole("button", { name: new RegExp(`^${finance.name}`) }), [1000, 500], [1001, 500]);

    expect(onNodeDragEnd).not.toHaveBeenCalled();
  });

  it("is not a control on a map nobody arranges", () => {
    const m = mountCanvas();
    m.canvas.setData(recordedMap);

    m.canvas.setCollapsed([finance.id]);

    expect(m.host.querySelector(".nm-summary")).not.toHaveAttribute("tabindex");
    expect(m.host.querySelector(".nm-summary")).toHaveAccessibleName(
      `${label(finance)}: 3 systems, 1 touched, 1 contained. Collapsed subnet`,
    );
  });

  it("marks a summary with how many of its systems the search matched", () => {
    const { canvas, host } = arranged();
    canvas.setCollapsed([finance.id]);

    canvas.highlight([fin7.id, recordedNode("WKS-FIN-03").id, dc.id]);

    const summary = host.querySelector(".nm-summary")!;
    expect(summary).toHaveClass("hl");
    expect(summary.querySelector(".nm-summary-match")).toHaveTextContent("2 matches");
  });

  it("unmarks a summary once the search is cleared", () => {
    const { canvas, host } = arranged();
    canvas.setCollapsed([finance.id]);
    canvas.highlight([fin7.id, recordedNode("WKS-FIN-03").id, dc.id]);

    canvas.highlight([]);

    const summary = host.querySelector(".nm-summary")!;
    expect(summary).not.toHaveClass("hl");
    expect(summary.querySelector(".nm-summary-match")).toHaveTextContent("");
  });

  it("tells screen readers how many of a summary's systems the search matched (regression: only its pill said so)", () => {
    const { canvas } = arranged();
    canvas.setCollapsed([finance.id]);
    const summary = screen.getByRole("button", { name: new RegExp(`^${finance.name}`) });

    canvas.highlight([fin7.id, recordedNode("WKS-FIN-03").id]);

    expect(summary).toHaveAccessibleName(
      `${label(finance)}: 3 systems, 1 touched, 1 contained, 2 matches. Collapsed subnet; press Enter to expand it`,
    );
  });

  it("tells screen readers of no matches once the search is cleared", () => {
    const { canvas } = arranged();
    canvas.setCollapsed([finance.id]);
    const summary = screen.getByRole("button", { name: new RegExp(`^${finance.name}`) });
    canvas.highlight([fin7.id, recordedNode("WKS-FIN-03").id]);

    canvas.highlight([]);

    expect(summary).toHaveAccessibleName(
      `${label(finance)}: 3 systems, 1 touched, 1 contained. Collapsed subnet; press Enter to expand it`,
    );
  });
});

describe("redrawing only what a drag moved", () => {
  /** Every shape the map draws, with each element's classes in one order (a mark may be added in another). */
  function picture(host: HTMLElement): string {
    const viewport = host.querySelector(".nm-viewport")!.cloneNode(true) as Element;
    for (const e of viewport.querySelectorAll("[class]")) e.setAttribute("class", [...e.classList].sort().join(" "));
    return viewport.innerHTML;
  }

  const grab = {
    system: (host: HTMLElement) => host.querySelector(`[data-id="${esx.id}"]`)!,
    selection: (host: HTMLElement) => host.querySelector(`[data-id="${dc.id}"]`)!,
    tile: (host: HTMLElement) => tilePart(host, servers.id, "strip"),
    summary: (host: HTMLElement) => host.querySelector(".nm-summary")!,
  };

  it.each([
    ["a virtual machines' host, out of its frame", grab.system, [0, 0], [600, 700]],
    ["every selected system", grab.selection, [0, 0], [1200, 300]],
    ["a tile, to the world's edge", grab.tile, [1300, 690], [100, 2000]],
    ["a collapsed subnet's summary", grab.summary, [1336, 415], [400, 800]],
  ] as const)("leaves the picture a full redraw draws, after dragging %s", (_case, target, from, to) => {
    const { canvas, host } = arranged();
    canvas.setCollapsed([finance.id]);
    canvas.setSelected([dc.id, hr.id]);
    canvas.highlight([dc.id, fin7.id]);

    dragFrom(target(host), from, to);
    const afterDrag = picture(host);
    canvas.setData({ ...recordedMap, nodes: recordedMap.nodes.map((n) => canvas.nodeData(n.id)!) });
    canvas.setLines(lines, { ttp: true, events: true });

    expect(afterDrag).toBe(picture(host));
  });
});
