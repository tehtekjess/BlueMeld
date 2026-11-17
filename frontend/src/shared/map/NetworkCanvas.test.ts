import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import type { MapData, MapLine, MapNode, MapWorld, Subnet } from "../types";
import copMapFixture from "../../test/fixtures/api/intel-cop-map.json";
import { badge, GROWN_WORLD, mountCanvas, recordedMap, recordedNode } from "./canvasTestKit";
import { BAND_TILE, DEFAULT_WORLD } from "./canvasModel";
import type { CanvasOptions } from "./NetworkCanvas";

const lines = recordedMap.lines!;
const copMap = copMapFixture as unknown as MapData;
const dc = recordedNode("DC-01");
const fs = recordedNode("FS-01");
const esx = recordedNode("ESX-01");
const web1 = recordedNode("WEB-01");
const web2 = recordedNode("WEB-02");
const ttp = (key: string): MapLine => lines.find((l) => l.layer === "ttp" && l.key === key)!;
/** The recorded TTP report from one system to another, and the one with no known source. */
const sourced = lines.find((l) => l.layer === "ttp" && l.from && l.to && !l.draft)!;
const unsourced = lines.find((l) => l.layer === "ttp" && !l.from)!;
const draft = lines.find((l) => l.layer === "ttp" && l.from && l.draft)!;
/** Where red space ends in the smallest world, in world units. */
const RED_COLUMN_END = DEFAULT_WORLD.bands.find((b) => b.band === "red")!.x1;
/** Each space's background tile: its column, inset. */
const bandTiles = (host: HTMLElement) =>
  [...host.querySelectorAll(".nm-band-bg")].map((r) => ["x", "width", "height"].map((a) => Number(r.getAttribute(a))));
const defaultActor = lines.find((l) => l.actor?.is_default)!.actor!;
const titleOf = (l: MapLine) => `${l.key} ${l.attack_id} ${l.technique_name} · ${l.actor!.name}`;
/** The SVG shape a line is drawn as, found by its title. */
const lineShape = (title: string) => screen.getByText(title, { selector: "title" }).parentElement!;

/** The recorded map, drawn. */
function drawn(opts: CanvasOptions = {}, data: MapData = recordedMap) {
  const m = mountCanvas(opts);
  m.canvas.setData(data);
  return m;
}

afterEach(() => document.body.replaceChildren());

describe("drawing the map", () => {
  it("draws the three spaces with their titles", () => {
    drawn();

    expect(screen.getByText("RED SPACE")).toBeInTheDocument();
    expect(screen.getByText("GREY SPACE")).toBeInTheDocument();
    expect(screen.getByText("BLUE SPACE")).toBeInTheDocument();
  });

  it("draws each space's column where the map's own world has it", () => {
    const { host } = drawn({}, { ...recordedMap, world: GROWN_WORLD });

    const inset = BAND_TILE.inset;
    expect(bandTiles(host)).toEqual(
      GROWN_WORLD.bands.map((b) => [b.x0 + inset, b.x1 - b.x0 - 2 * inset, GROWN_WORLD.height - 2 * inset]),
    );
  });

  it("draws a map recorded before maps grew in the smallest world", () => {
    const { host } = drawn({}, { ...recordedMap, world: undefined });

    expect(bandTiles(host)).toEqual([
      [6, 484, 988],
      [502, 532, 988],
      [1046, 548, 988],
    ]);
  });

  it("draws a sliver of a space at a cropped replay's edge without a broken tile or a title spilling over (regression)", () => {
    const cropped: MapWorld = {
      width: 1600,
      height: 1000,
      bands: [
        { band: "grey", x0: 0, x1: 8 },
        { band: "blue", x0: 8, x1: 1600 },
      ],
    };
    const { host } = drawn({}, { ...recordedMap, world: cropped });

    expect(bandTiles(host)).toEqual([
      [6, 0, 988],
      [14, 1580, 988],
    ]);
    expect(screen.queryByText("GREY SPACE")).not.toBeInTheDocument();
    expect(screen.getByText("BLUE SPACE")).toBeInTheDocument();
  });

  it("names the spaces with the organization's own titles", () => {
    drawn({ bandTitles: { blue: "Our network" } });

    expect(screen.getByText("OUR NETWORK")).toBeInTheDocument();
    expect(screen.getByText("RED SPACE")).toBeInTheDocument();
  });

  it("is one image to screen readers, named as a network map", () => {
    const { canvas } = drawn();

    expect(canvas.svg).toHaveAttribute("role", "group"); // regression: an image hid its focusable nodes
    expect(canvas.svg).toHaveAccessibleName("Network map");
  });

  it("draws a badge for every system", () => {
    drawn();

    expect(screen.getAllByLabelText(/ space/)).toHaveLength(recordedMap.nodes.length);
  });

  it.each([
    ["DC-01", "DC-01: Domain controller, blue space, touched"],
    ["ESX-01", "ESX-01: Hypervisor, blue space"],
    ["VPN-GW", "VPN-GW: VPN gateway, blue space, touched"],
    ["WKS-FIN-07", "WKS-FIN-07: Workstation, blue space, contained"],
    ["203.0.113.44", "203.0.113.44: Adversary infrastructure, red space, contained"],
    ["198.51.100.7", "198.51.100.7: Internet host, grey space, touched"],
  ])("names %s's badge with its device, space and state", (label, name) => {
    drawn();

    expect(badge(label)).toHaveAccessibleName(name);
  });

  it("writes each system's name under its badge, cut short when long", () => {
    drawn({}, { ...recordedMap, nodes: [{ ...dc, label: "finance-file-server-primary.corp.example" }] });

    expect(screen.getByText("finance-file-server-pri…")).toBeInTheDocument();
  });

  it("draws adversary infrastructure as a hexagon, so it reads without colour", () => {
    drawn();

    expect(badge("203.0.113.44").querySelector("polygon")).not.toBeNull();
    expect(badge("DC-01").querySelector("polygon")).toBeNull();
  });

  it("draws a placeholder's badge as a placeholder", () => {
    drawn({}, { ...recordedMap, nodes: [{ ...dc, kind: "placeholder" }] });

    expect(badge("DC-01").querySelector(".nm-shape")).toHaveClass("placeholder");
  });

  it("draws a system's own device icon again when its device changes", () => {
    const { canvas } = drawn({}, { ...recordedMap, nodes: [dc] });
    const before = badge("DC-01").querySelector(".nm-icon")!.innerHTML;

    canvas.setData({ ...recordedMap, nodes: [{ ...dc, device_type: "laptop" }] });

    expect(badge("DC-01")).toHaveAccessibleName("DC-01: Laptop, blue space, touched");
    expect(badge("DC-01").querySelector(".nm-icon")!.innerHTML).not.toBe(before);
  });

  it("shows no count on a system in no investigations", () => {
    drawn();

    expect(badge("ESX-01").querySelector(".nm-badge")).toBeNull();
  });

  it.each([
    [1, "13"],
    [9, "13"],
    [10, "18"],
    [120, "18"],
  ])("shows a count of %d investigations in a pill %s wide", (investigations, width) => {
    drawn({}, { ...recordedMap, nodes: [{ ...dc, investigations }] });

    const pill = within(badge("DC-01")).getByText(String(investigations)).closest(".nm-badge")!;
    expect(pill.querySelector("rect")).toHaveAttribute("width", width);
  });
});

describe("updating the data", () => {
  it("updates a kept system's badge in place", () => {
    const { canvas } = drawn();
    const before = badge("DC-01");

    canvas.setData({ ...recordedMap, nodes: [{ ...dc, state: "compromised" }] });

    expect(badge("DC-01")).toBe(before);
    expect(before).toHaveAccessibleName("DC-01: Domain controller, blue space, compromised");
  });

  it("removes systems no longer in the data and adds new ones", () => {
    const { canvas } = drawn({}, { ...recordedMap, nodes: [dc, fs] });

    canvas.setData({ ...recordedMap, nodes: [fs, esx] });

    expect(screen.queryByLabelText(/^DC-01:/)).not.toBeInTheDocument();
    expect(screen.getAllByLabelText(/ space/).map((b) => b.getAttribute("data-id"))).toEqual([fs.id, esx.id]);
  });

  it("draws a system with no state as untouched", () => {
    drawn({}, { ...recordedMap, nodes: [{ ...dc, state: undefined }] });

    expect(badge("DC-01")).toHaveAccessibleName("DC-01: Domain controller, blue space");
  });

  it("shows the states it is given over the systems' own", () => {
    const { canvas } = drawn();

    canvas.setStates({ [dc.id]: "contained" });

    expect(badge("DC-01")).toHaveAccessibleName("DC-01: Domain controller, blue space, contained");
    expect(badge("FS-01")).toHaveAccessibleName("FS-01: File server, blue space, compromised");
  });

  it("goes back to the systems' own states when given none", () => {
    const { canvas } = drawn();
    canvas.setStates({ [dc.id]: "contained" });

    canvas.setStates({});

    expect(badge("DC-01")).toHaveAccessibleName("DC-01: Domain controller, blue space, touched");
  });

  it("fades all but the highlighted systems", () => {
    const { canvas } = drawn();

    canvas.highlight([dc.id]);

    expect(canvas.root).toHaveClass("nm-has-hl");
    expect(badge("DC-01")).toHaveClass("hl");
    expect(badge("FS-01")).not.toHaveClass("hl");
  });

  it("fades nothing when no system is highlighted", () => {
    const { canvas } = drawn();
    canvas.highlight([dc.id]);

    canvas.highlight([]);

    expect(canvas.root).not.toHaveClass("nm-has-hl");
    expect(badge("DC-01")).not.toHaveClass("hl");
  });

  it("marks the systems picked for a merge", () => {
    const { canvas } = drawn();

    canvas.setSelected([dc.id, fs.id]);

    expect(badge("DC-01")).toHaveClass("sel");
    expect(badge("FS-01")).toHaveClass("sel");
    expect(badge("ESX-01")).not.toHaveClass("sel");
  });

  it.each([
    ["an event half an hour before now", 30, "1"],
    ["an event two days before now", 48 * 60, "0.4"],
  ])("warms a system's halo for %s", (_case, minutesAgo, heat) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse(dc.last_event_at!) + minutesAgo * 60_000);

    drawn();

    vi.useRealTimers();
    expect(badge("DC-01").querySelector<SVGElement>(".nm-halo")!.style.getPropertyValue("--heat")).toBe(heat);
  });

  it("leaves the halo cold for a system with no events", () => {
    drawn();

    expect(badge("ESX-01").querySelector<SVGElement>(".nm-halo")!.style.getPropertyValue("--heat")).toBe("0");
  });

  it("gives each system's data and position back", () => {
    const { canvas } = drawn({}, { ...recordedMap, nodes: [dc, fs] });

    expect(canvas.nodeData(dc.id)).toEqual(dc);
    expect(canvas.nodeData("sys_not_on_the_map")).toBeUndefined();
    expect(canvas.positions()).toEqual([
      { node_id: dc.id, x: dc.x, y: dc.y },
      { node_id: fs.id, x: fs.x, y: fs.y },
    ]);
  });

  it("places a position in world units", () => {
    const { canvas } = drawn();

    expect(canvas.pos({ x: 0.5, y: 0.25 })).toEqual([800, 250]);
  });

  it("places a position in the units of the map's own world", () => {
    const { canvas } = drawn({}, { ...recordedMap, world: GROWN_WORLD });

    expect(canvas.pos({ x: 0.5, y: 0.25 })).toEqual([3200, 1000]);
  });
});

describe("subnets and hosts", () => {
  it.each(recordedMap.subnets.map((s) => [s.name, `${s.name} · ${s.cidr}`]))(
    "draws a tile around the %s subnet, named with its CIDR",
    (_name, title) => {
      drawn();

      expect(screen.getByText(title)).toBeInTheDocument();
    },
  );

  it("names a subnet without a name by its CIDR", () => {
    const servers = recordedMap.subnets.find((s) => s.id === dc.subnet_id)!;

    drawn({}, { ...recordedMap, subnets: [{ ...servers, name: "" }] });

    expect(screen.getByText(servers.cidr)).toBeInTheDocument();
  });

  it("draws unnamed tiles for subnets it has no details of", () => {
    const { host } = drawn({}, { ...recordedMap, subnets: [] });

    expect(host.querySelectorAll(".nm-subnet")).toHaveLength(recordedMap.subnets.length);
    expect(screen.queryByText(/ · 10\./)).not.toBeInTheDocument();
  });

  it.each(["red", "grey"] as const)("draws a %s subnet's tile in its own colour, named with its CIDR", (band) => {
    const outside: Subnet = { id: "sub_out", name: "Outside", cidr: "203.0.113.0/24", band, is_blue: false };
    const red = recordedNode("203.0.113.44");

    const { host } = drawn(
      {},
      { ...recordedMap, nodes: [{ ...red, band, subnet_id: outside.id }], subnets: [outside] },
    );

    expect(screen.getByText("Outside · 203.0.113.0/24")).toHaveClass(`band-${band}`);
    expect(host.querySelector(".nm-subnet")).toHaveClass(`band-${band}`);
  });

  it("gives a system moved out of its subnet's space by hand a tile of its subnet in its own column", () => {
    const servers = recordedMap.subnets.find((s) => s.id === dc.subnet_id)!;
    const moved = { ...fs, band: "red" as const, subnet_id: dc.subnet_id, x: 0.15 };

    const { host } = drawn({}, { ...recordedMap, nodes: [dc, moved], subnets: [{ ...servers, band: "blue" }] });

    const tiles = [...host.querySelectorAll(".nm-subnet")];
    expect(screen.getAllByText(`${servers.name} · ${servers.cidr}`)).toHaveLength(2);
    expect(tiles.map((t) => t.getAttribute("class"))).toEqual(["nm-subnet band-blue", "nm-subnet band-blue"]);
    expect(tiles.map((t) => Number(t.getAttribute("x")) < RED_COLUMN_END)).toEqual([false, true]);
  });

  it.each([
    [true, "band-blue"],
    [false, "band-grey"],
  ])("colours a subnet recorded before subnets had a band by its blue flag (%s)", (isBlue, colour) => {
    const servers = recordedMap.subnets.find((s) => s.id === dc.subnet_id)!;
    const old: Subnet = { id: servers.id, name: servers.name, cidr: servers.cidr, is_blue: isBlue };

    const { host } = drawn({}, { ...recordedMap, nodes: [dc], subnets: [old] });

    expect(host.querySelector(".nm-subnet")).toHaveClass(colour);
  });

  it("cuts a long subnet label short like a system's, its whole text in a tooltip (regression: it ran into the next column)", () => {
    const name = "Engineering and research lab workstations (IPv6)";
    const lab: Subnet = { id: "sub_lab", name, cidr: "fd88:10::/64", band: "red", is_blue: false };

    const { host } = drawn({}, { ...recordedMap, nodes: [{ ...dc, band: "red", subnet_id: lab.id }], subnets: [lab] });

    const label = host.querySelector(".nm-subnet-label")!;
    expect(label.firstChild).toHaveTextContent("Engineering and research lab workstatio…");
    expect(label.querySelector("title")).toHaveTextContent(`${name} · fd88:10::/64`);
  });

  it("gives a subnet label that fits no tooltip", () => {
    const { host } = drawn();

    expect(host.querySelector(".nm-subnet-label title")).toBeNull();
  });

  it("frames a host with the guests placed next to it", () => {
    drawn();

    expect(screen.getByText("ESX-01 · 2 guests")).toBeInTheDocument();
    expect(badge("WEB-01")).toHaveClass("guest");
  });

  it("counts a single guest", () => {
    drawn({}, { ...recordedMap, nodes: [esx, web1] });

    expect(screen.getByText("ESX-01 · 1 guest")).toBeInTheDocument();
  });

  it("joins a guest placed far from its host with a 'runs on' line instead of the frame", () => {
    drawn({}, { ...recordedMap, nodes: [esx, web1, { ...web2, x: 0.1, y: 0.9 }] });

    expect(screen.getByText("WEB-02 runs on ESX-01", { selector: "title" })).toBeInTheDocument();
    expect(screen.queryByText("WEB-01 runs on ESX-01", { selector: "title" })).not.toBeInTheDocument();
    expect(screen.getByText("ESX-01 · 2 guests")).toBeInTheDocument();
  });

  describe("in a tile's grid of cells, a cell (80 units) apart", () => {
    /** A world a little wider than the smallest: blue space from 1040 to 1808. */
    const WIDER: MapWorld = {
      width: 1808,
      height: 1020,
      bands: [
        { band: "red", x0: 0, x1: 496 },
        { band: "grey", x0: 496, x1: 1040 },
        { band: "blue", x0: 1040, x1: 1808 },
      ],
    };
    /** A system in ESX-01's tile, `cells` cells right of it on its row, on world `w`. */
    const cellsRight = (cells: number, w: MapWorld, runsOn: string | null, id: string): MapNode => ({
      ...web1,
      id,
      label: id.toUpperCase(),
      runs_on_id: runsOn,
      x: (1080 + cells * 80) / w.width,
      y: esx.y,
    });
    const hostAt = (w: MapWorld): MapNode => ({ ...esx, x: 1080 / w.width });

    it("frames every guest in the cells after its host however far along the row they run (regression: those past 0.3 of the world across got 'runs on' lines)", () => {
      const guests = [1, 2, 3, 4, 5, 6, 7, 8].map((c) => cellsRight(c, WIDER, esx.id, `vm-${c}`));

      drawn({}, { ...recordedMap, world: WIDER, nodes: [hostAt(WIDER), ...guests] });

      expect(screen.getByText("ESX-01 · 8 guests")).toBeInTheDocument();
      expect(screen.queryByText(/runs on/, { selector: "title" })).not.toBeInTheDocument();
    });

    it("joins a guest dragged along a full row with a 'runs on' line, rather than framing the systems between (regression: a large world's frame reached them)", () => {
      const between = [1, 2, 3, 4, 5].map((c) => cellsRight(c, GROWN_WORLD, null, `wks-${c}`));
      const guest = cellsRight(6, GROWN_WORLD, esx.id, "vm-far");

      drawn({}, { ...recordedMap, world: GROWN_WORLD, nodes: [hostAt(GROWN_WORLD), ...between, guest] });

      expect(screen.getByText("VM-FAR runs on ESX-01", { selector: "title" })).toBeInTheDocument();
    });

    it.each([
      ["frames a guest in the next cell", 1, false],
      ["joins a guest two cells along, past an empty one, with a 'runs on' line", 2, true],
    ])("%s", (_case, cells, line) => {
      const rest = [4, 5, 6].map((c) => cellsRight(c, WIDER, null, `wks-${c}`));
      const guest = cellsRight(cells, WIDER, esx.id, "vm-1");

      drawn({}, { ...recordedMap, world: WIDER, nodes: [hostAt(WIDER), guest, ...rest] });

      expect(screen.queryByText("VM-1 runs on ESX-01", { selector: "title" }) !== null).toBe(line);
    });
  });

  it("joins a guest in another subnet with a 'runs on' line, however close", () => {
    drawn({}, { ...recordedMap, nodes: [esx, { ...web1, subnet_id: dc.subnet_id }] });

    expect(screen.getByText("WEB-01 runs on ESX-01", { selector: "title" })).toBeInTheDocument();
    expect(screen.queryByText(/^ESX-01 · /)).not.toBeInTheDocument();
  });

  it("joins a guest moved by hand to another band's column with a 'runs on' line, however close (regression: its host's frame stretched across the columns)", () => {
    drawn({}, { ...recordedMap, nodes: [esx, { ...web1, band: "grey", x: 0.6 }] });

    expect(screen.getByText("WEB-01 runs on ESX-01", { selector: "title" })).toBeInTheDocument();
    expect(screen.queryByText(/^ESX-01 · /)).not.toBeInTheDocument();
  });

  it("frames a guest with no subnet with its host, in whose tile the layout places it", () => {
    drawn({}, { ...recordedMap, nodes: [esx, { ...web1, subnet_id: null }] });

    expect(screen.getByText("ESX-01 · 1 guest")).toBeInTheDocument();
    expect(screen.queryByText("WEB-01 runs on ESX-01", { selector: "title" })).not.toBeInTheDocument();
  });

  it("keeps a gap between the frames of hosts on neighbouring rows, a cell apart (regression: they touched)", () => {
    const fsOnRow2 = { ...fs, subnet_id: esx.subnet_id, x: esx.x, y: esx.y + 80 / 1000 };
    const guestOfFs = { ...web2, runs_on_id: fs.id, x: web1.x, y: fsOnRow2.y };
    const { host } = drawn({}, { ...recordedMap, nodes: [esx, web1, fsOnRow2, guestOfFs] });

    const [upper, lower] = [...host.querySelectorAll(".nm-hostframe")].map((r) => ({
      top: Number(r.getAttribute("y")),
      bottom: Number(r.getAttribute("y")) + Number(r.getAttribute("height")),
    }));
    // at least 4 world units: 2 pixels at the zoom where labels start to show
    expect(lower!.top - upper!.bottom).toBeGreaterThanOrEqual(4);
  });

  it("draws nothing for a guest whose host is not on the map", () => {
    drawn({}, { ...recordedMap, nodes: [web1, web2] });

    expect(screen.queryByText(/runs on|guest/)).not.toBeInTheDocument();
  });
});

describe("stored edges", () => {
  it("draws trusts apart from the live links", () => {
    const { host } = drawn();

    expect(host.querySelectorAll(".nm-static.kind-trust")).toHaveLength(
      recordedMap.edges.filter((e) => e.kind === "trust").length,
    );
    expect(host.querySelectorAll(".nm-edges .nm-edge.kind-link")).toHaveLength(
      recordedMap.edges.filter((e) => e.kind === "link").length,
    );
  });

  it("points connections with an arrowhead and draws the busiest pair thickest", () => {
    const edges = [
      { from: dc.id, to: fs.id, kind: "connection", count: 1 },
      { from: fs.id, to: esx.id, kind: "connection", count: 3 },
      { from: esx.id, to: dc.id, kind: "link" },
    ];

    const { host } = drawn({}, { ...recordedMap, edges });

    const [quiet, busy, link] = [...host.querySelectorAll(".nm-edge")];
    expect(quiet).toHaveAttribute("stroke-width", "2.80");
    expect(busy).toHaveAttribute("stroke-width", "4.40");
    expect(busy).toHaveAttribute("marker-end", "url(#nm-arrow-edge)");
    expect(link).toHaveAttribute("marker-end", "");
  });

  it("skips an edge to a system not on the map", () => {
    const { host } = drawn({}, { ...recordedMap, edges: [{ from: dc.id, to: "sys_gone", kind: "link" }] });

    expect(host.querySelector(".nm-edge")).toBeNull();
  });

  it("draws no edges when the data has none", () => {
    const { host } = drawn({}, { nodes: recordedMap.nodes } as MapData);

    expect(host.querySelector("path.nm-edge, path.nm-static")).toBeNull();
  });

  it.each([
    [false, "none"],
    [true, ""],
  ])("shows the live edges: %s", (show, display) => {
    const { canvas, host } = drawn();

    canvas.showLiveEdges(show);

    expect(host.querySelector<SVGElement>(".nm-edges")!.style.display).toBe(display);
  });
});

describe("computed lines", () => {
  it("draws TTP reports by default, titled with technique and actor", () => {
    const { canvas } = drawn();

    canvas.setLines(lines);

    expect(lineShape(titleOf(sourced))).toHaveAttribute("marker-end", "url(#nm-arrow-line)");
  });

  it("leaves the events layer off unless asked", () => {
    const { canvas } = drawn();

    canvas.setLines(lines);

    expect(screen.queryByText(/^\d+ events?: /)).not.toBeInTheDocument();
  });

  it("draws the events layer when asked, the busiest pair thickest", () => {
    const busiest = lines.find((l) => l.layer === "events" && l.count === 2)!;
    const { canvas } = drawn();

    canvas.setLines(lines, { events: true });

    expect(lineShape(`2 events: ${busiest.kinds!.join(", ")}`)).toHaveAttribute("stroke-width", "3.60");
    expect(screen.getAllByText(/^1 event: /)[0]!.parentElement).toHaveAttribute("stroke-width", "2.64");
  });

  it("hides TTP reports when asked", () => {
    const { canvas } = drawn();

    canvas.setLines(lines, { ttp: false });

    expect(screen.queryByText(titleOf(sourced))).not.toBeInTheDocument();
  });

  it("shows only one actor's reports when filtered, but every events line", () => {
    const { canvas } = drawn();

    canvas.setLines(lines, { events: true, actorFilter: defaultActor.id });

    expect(screen.getByText(titleOf(ttp("BLUE1-T9")))).toBeInTheDocument();
    expect(screen.queryByText(titleOf(sourced))).not.toBeInTheDocument();
    expect(screen.getAllByText(/^\d+ events?: /)).toHaveLength(lines.filter((l) => l.layer === "events").length);
  });

  it("rings the target of a report with no known source", () => {
    const { canvas } = drawn();

    canvas.setLines([unsourced]);

    expect(lineShape(titleOf(unsourced))).toHaveClass("nm-line-ring");
  });

  it("dashes draft reports", () => {
    const { canvas } = drawn();

    canvas.setLines([draft, { ...unsourced, draft: true }]);

    expect(lineShape(`${titleOf(draft)} (draft)`)).toHaveClass("draft");
    expect(lineShape(`${titleOf(unsourced)} (draft)`)).toHaveClass("draft");
  });

  it("rings the systems a report affected that are on the map", () => {
    const { canvas, host } = drawn();

    canvas.setLines([{ ...sourced, affected: [fs.id, "sys_gone"] }]);

    expect(host.querySelectorAll(".nm-line-affected")).toHaveLength(1);
  });

  it("fans out parallel lines between one pair", () => {
    const { canvas } = drawn();

    canvas.setLines([sourced, { ...sourced, key: "BLUE1-T99" }]);

    const first = lineShape(titleOf(sourced)).getAttribute("d");
    expect(lineShape(titleOf({ ...sourced, key: "BLUE1-T99" }))).not.toHaveAttribute("d", first);
  });

  it("draws nothing for a line whose systems are not on the map", () => {
    const { canvas } = drawn();

    canvas.setLines([{ ...sourced, from: "sys_gone", to: "sys_gone_too" }]);

    expect(screen.queryByText(titleOf(sourced))).not.toBeInTheDocument();
  });

  it("draws lines given before the systems once the systems arrive", () => {
    const { canvas } = mountCanvas();
    canvas.setLines([sourced]);

    canvas.setData(recordedMap);

    expect(screen.getByText(titleOf(sourced))).toBeInTheDocument();
  });

  it("calls back with the line clicked", () => {
    const onLineClick = vi.fn();
    const { canvas } = drawn({ onLineClick });
    canvas.setLines([sourced, unsourced]);

    fireEvent.click(lineShape(titleOf(unsourced)));

    expect(onLineClick).toHaveBeenCalledWith(unsourced, expect.any(MouseEvent));
  });

  it("draws the COP's actor TTPs, which can be turned off", () => {
    const actorLine = copMap.lines!.find((l) => l.from && l.to)!;
    const title = `${actorLine.attack_id} ${actorLine.technique_name} · ${actorLine.actor!.name}`;
    const { canvas } = drawn({}, copMap);
    canvas.setLines(copMap.lines!);
    expect(screen.getByText(title)).toBeInTheDocument();

    canvas.setLines(copMap.lines!, { actor_ttps: false });

    expect(screen.queryByText(title)).not.toBeInTheDocument();
  });
});

describe("pointer and keyboard", () => {
  it("calls back when a system is clicked", () => {
    const onNodeClick = vi.fn();
    drawn({ onNodeClick });

    fireEvent.click(badge("DC-01"));

    expect(onNodeClick).toHaveBeenCalledWith(dc, expect.any(MouseEvent));
  });

  it.each(["Enter", " "])("activates a focused system with %j", (key) => {
    const onNodeClick = vi.fn();
    drawn({ onNodeClick });

    const handled = !fireEvent.keyDown(badge("DC-01"), { key });

    expect(onNodeClick).toHaveBeenCalledWith(dc, expect.any(KeyboardEvent));
    expect(handled).toBe(true);
  });

  it("ignores other keys on a system", () => {
    const onNodeClick = vi.fn();
    drawn({ onNodeClick });

    fireEvent.keyDown(badge("DC-01"), { key: "a" });

    expect(onNodeClick).not.toHaveBeenCalled();
  });

  it.each([
    ["can be clicked", { onNodeClick: vi.fn() }, "0"],
    ["cannot be clicked", {}, "-1"],
  ])("lets a system that %s take focus accordingly", (_case, opts, tabindex) => {
    drawn(opts);

    expect(badge("DC-01")).toHaveAttribute("tabindex", tabindex);
  });

  it("opens the map's own menu on a right-click", () => {
    const onNodeContext = vi.fn();
    drawn({ onNodeContext });

    const browserMenu = fireEvent.contextMenu(badge("DC-01"));

    expect(onNodeContext).toHaveBeenCalledWith(dc, expect.any(MouseEvent));
    expect(browserMenu).toBe(false);
  });

  it("leaves a right-click to the browser without a menu of its own", () => {
    drawn();

    expect(fireEvent.contextMenu(badge("DC-01"))).toBe(true);
  });

  it("calls back for a click on the background or a space's tile", () => {
    const onBackgroundClick = vi.fn();
    const { canvas, host } = drawn({ onBackgroundClick });

    fireEvent.click(canvas.svg);
    fireEvent.click(host.querySelector(".nm-band-bg")!);

    expect(onBackgroundClick).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["a system", () => badge("DC-01")],
    ["a subnet tile", () => document.querySelector(".nm-subnet")!],
  ])("does not count a click on %s as the background", (_case, target) => {
    const onBackgroundClick = vi.fn();
    drawn({ onBackgroundClick });

    fireEvent.click(target());

    expect(onBackgroundClick).not.toHaveBeenCalled();
  });
});

describe("the tooltip", () => {
  const tip = (host: HTMLElement) => host.querySelector<HTMLElement>(".nm-tip")!;

  it("shows a hovered system's details", () => {
    const { host } = drawn();

    fireEvent.mouseEnter(badge("DC-01"));

    expect(tip(host)).toHaveClass("show");
    expect(within(tip(host)).getByText("blue space · touched")).toBeInTheDocument();
  });

  it("hides when the pointer leaves", () => {
    const { host } = drawn();
    fireEvent.mouseEnter(badge("DC-01"));

    fireEvent.mouseLeave(badge("DC-01"));

    expect(tip(host)).not.toHaveClass("show");
  });

  it("counts a system's boards in the organization's words, given in its options", () => {
    const { host } = drawn({ investigationNouns: { one: "case", many: "cases" } });

    fireEvent.mouseEnter(badge("WKS-HR-02"));

    expect(within(tip(host)).getByText("2 cases · 2 events")).toBeInTheDocument();
  });

  it("says 'investigation' without the organization's words, in the singular for one", () => {
    const { host } = drawn();

    fireEvent.mouseEnter(badge("DC-01"));

    expect(within(tip(host)).getByText("1 investigation · 1 event")).toBeInTheDocument();
  });

  it("names the host a guest runs on", () => {
    const { host } = drawn();

    fireEvent.mouseEnter(badge("WEB-01"));

    expect(within(tip(host)).getByText("runs on ESX-01")).toBeInTheDocument();
  });

  it("names no host for a guest whose host is not on the map", () => {
    const { host } = drawn({}, { ...recordedMap, nodes: [web1] });

    fireEvent.mouseEnter(badge("WEB-01"));

    expect(within(tip(host)).queryByText(/runs on/)).not.toBeInTheDocument();
  });

  it("stays inside the map beside a system at its right edge", () => {
    const { host } = drawn();

    fireEvent.mouseEnter(badge("FS-01"));

    expect(tip(host).style.left).toBe("780px");
  });

  it("is not drawn when turned off", () => {
    const { host } = drawn({ tooltip: false });

    fireEvent.mouseEnter(badge("DC-01"));

    expect(host.querySelector(".nm-tip")).toBeNull();
  });
});

describe("removing the map", () => {
  it("takes the map off the page and stops watching its size", () => {
    const { canvas, host, disconnect } = drawn();

    canvas.destroy();

    expect(host).toBeEmptyDOMElement();
    expect(disconnect).toHaveBeenCalled();
  });
});
