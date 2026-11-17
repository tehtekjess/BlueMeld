import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { drawTile } from "@shared/map/canvasTiles";
import type { TileRef } from "@shared/map/NetworkCanvas";
import { generatedMap, subnetId } from "@shared/map/scaleTestKit";
import type { MapData, Me } from "@shared/types";
import { nth, reply } from "../../test/render";
import {
  drawnCanvas,
  loadsInTurn,
  me,
  recordedMap,
  renderMap,
  system,
  wsId,
  type FakeMapCanvas,
} from "./networkmap/mapTestKit";

// The canvas draws with SVG and d3; here it is a stand-in that records its calls and plays gestures back.
vi.mock("@shared/map/NetworkCanvas", async () => ({
  NetworkCanvas: (await import("./networkmap/fakeMapCanvasTestKit")).FakeMapCanvas,
}));

/** Alice: an investigator of Blue team 1, not its lead. */
const investigator: Me = {
  ...me,
  workspaces: me.workspaces.map((w) => (w.id === wsId ? { ...w, roles: ["investigator"] } : w)),
};
const dc = system("DC-01");
const fs = system("FS-01");
const hr = system("WKS-HR-02");
const servers = recordedMap().subnets.find((s) => s.id === dc.subnet_id)!;
const serversTile: TileRef = {
  subnetId: servers.id,
  band: "blue",
  label: `${servers.name} · ${servers.cidr}`,
  count: 2,
  collapsed: false,
};
const STORAGE_KEY = `bluemeld.map.collapsed.${wsId}`;
const SEARCH = "Find a system, address, or role";
const SVG_NS = "http://www.w3.org/2000/svg";
const moved = [
  { node_id: dc.id, x: 0.71, y: 0.2 },
  { node_id: fs.id, x: 0.75, y: 0.2 },
];

// The faked canvas draws nothing, so a test that needs a tile on the page draws one the way the canvas does.
afterEach(() => {
  document.querySelectorAll("svg.stand-in").forEach((s) => s.remove());
});

/** `tile` drawn on the page as the map draws it (removed after the test); its label strip. */
function drawnStrip(tile: TileRef): SVGRectElement {
  const svg = document.body.appendChild(document.createElementNS(SVG_NS, "svg"));
  svg.setAttribute("class", "stand-in");
  const layer = svg.appendChild(document.createElementNS(SVG_NS, "g"));
  const model = { ...tile, key: `${tile.band} ${tile.subnetId}`, colour: `band-${tile.band}`, memberIds: [] };
  return drawTile(layer, model, { interactive: true }).strip!;
}

/** The subnets the canvas was last told to collapse, sorted. */
function collapsedOn(canvas: FakeMapCanvas): string[] {
  const [ids] = nth(canvas.called("setCollapsed"), -1) as [Iterable<string>];
  return [...ids].sort();
}

/** A generated map of `systems` systems in `subnets` subnets of equal size. */
function bigMap(systems: number, subnets: number): MapData {
  return generatedMap({ systems, subnets, lines: 0, edges: 0 });
}

/** `map` with `count` more systems in its first subnet: copies of its first system, under new ids. */
function withMore(map: MapData, count: number): MapData {
  const first = nth(map.nodes, 0);
  const more = Array.from({ length: count }, (_, i) => ({ ...first, id: `${first.id}_copy_${i}` }));
  return { ...map, nodes: [...map.nodes, ...more] };
}

describe("network map: arranging", () => {
  it("saves every system a tile or selection drag moved, in one request", async () => {
    const { api } = renderMap({ "PUT /workspaces/:ws/map/positions": {} });

    (await drawnCanvas()).dragEnd(moved);

    await waitFor(() => expect(api.called(`PUT /workspaces/${wsId}/map/positions`)).toHaveLength(1));
    expect(nth(api.called(`PUT /workspaces/${wsId}/map/positions`), 0).body).toEqual({
      positions: [
        { system_id: dc.id, x: 0.71, y: 0.2 },
        { system_id: fs.id, x: 0.75, y: 0.2 },
      ],
    });
  });

  it("puts the systems back where the map has them when a drag's save fails (regression: they stayed where they were dropped)", async () => {
    renderMap({ "PUT /workspaces/:ws/map/positions": reply(500, { detail: "The positions could not be saved" }) });
    const canvas = await drawnCanvas();

    canvas.dragEnd(moved);

    expect(await screen.findByText(/The positions could not be saved/)).toBeInTheDocument();
    await waitFor(() => expect(canvas.called("setData")).toHaveLength(2));
    expect(nth(canvas.called("setData"), -1)).toEqual([recordedMap()]);
  });

  it("loads the map again when a drag's save fails, for where others put the systems meanwhile", async () => {
    const { api } = renderMap({ "PUT /workspaces/:ws/map/positions": reply(500, { detail: "Not saved" }) });
    const canvas = await drawnCanvas();

    canvas.dragEnd(moved);

    await waitFor(() => expect(api.called(`GET /workspaces/${wsId}/map`)).toHaveLength(2));
  });

  it("resets the whole map for everyone after asking a lead", async () => {
    const { api } = renderMap({ "POST /workspaces/:ws/map/reset-positions": {} });
    await drawnCanvas();

    fireEvent.click(screen.getByRole("button", { name: "Layout" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("Reset the whole map?");
    expect(screen.getByRole("dialog")).toHaveTextContent("every arrangement people made is lost");
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Reset" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(nth(api.called(`POST /workspaces/${wsId}/map/reset-positions`), 0).body).toEqual({});
    await waitFor(() => expect(api.called(`GET /workspaces/${wsId}/map`)).toHaveLength(2));
  });

  it("keeps the whole map's reset open with the reason when it fails", async () => {
    renderMap({
      "POST /workspaces/:ws/map/reset-positions": reply(403, { detail: "Only a lead can reset the whole map" }),
    });
    await drawnCanvas();

    fireEvent.click(screen.getByRole("button", { name: "Layout" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Reset" }));

    expect(await within(screen.getByRole("dialog")).findByRole("alert")).toHaveTextContent(
      "Only a lead can reset the whole map",
    );
  });

  it("offers the whole map's reset to a lead only", async () => {
    renderMap({}, investigator);
    await drawnCanvas();

    expect(screen.queryByRole("button", { name: "Layout" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Find duplicates" })).toBeInTheDocument();
  });

  it("puts one subnet back in the automatic layout from its tile's menu, for any member, after asking", async () => {
    const { api } = renderMap({ "POST /workspaces/:ws/map/reset-positions": {} }, investigator);
    const canvas = await drawnCanvas();

    canvas.tileMenu(serversTile);
    const menu = await screen.findByRole("menu", { name: `${serversTile.label} actions` });
    expect(menu).toHaveTextContent("2 systems");
    fireEvent.click(within(menu).getByRole("button", { name: /Reset this subnet/ }));
    expect(screen.getByRole("dialog")).toHaveTextContent("Reset this subnet?");
    expect(screen.getByRole("dialog")).toHaveTextContent(`The systems of ${serversTile.label} go back`);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Reset" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(nth(api.called(`POST /workspaces/${wsId}/map/reset-positions`), 0).body).toEqual({
      subnet_id: servers.id,
    });
  });

  it("takes the focus into a tile's menu", async () => {
    renderMap();
    const canvas = await drawnCanvas();
    drawnStrip(serversTile).focus();

    canvas.tileMenu(serversTile);

    const menu = await screen.findByRole("menu");
    expect(within(menu).getByRole("button", { name: "Collapse subnet" })).toHaveFocus();
  });

  it("gives the focus back to the tile's label strip when its menu closes", async () => {
    renderMap();
    const canvas = await drawnCanvas();
    const strip = drawnStrip(serversTile);
    strip.focus();
    canvas.tileMenu(serversTile);
    await screen.findByRole("menu");

    fireEvent.keyDown(window, { key: "Escape" });

    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    expect(strip).toHaveFocus();
  });

  it("gives the focus to the tile's strip drawn again when the map was updated while its menu was open (regression: Escape dropped the focus to the page)", async () => {
    renderMap();
    const canvas = await drawnCanvas();
    const before = drawnStrip(serversTile);
    before.focus();
    canvas.tileMenu(serversTile);
    await screen.findByRole("menu");
    before.closest("svg")!.remove();
    const redrawn = drawnStrip(serversTile);

    fireEvent.keyDown(window, { key: "Escape" });

    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    expect(redrawn).toHaveFocus();
  });

  it("takes the focus into the subnet's reset dialog from the tile's menu (regression: it went back to the strip behind the dialog, where Enter opened the menu again)", async () => {
    renderMap();
    const canvas = await drawnCanvas();
    drawnStrip(serversTile).focus();
    canvas.tileMenu(serversTile);

    fireEvent.click(await screen.findByRole("button", { name: /Reset this subnet/ }));

    expect(screen.getByRole("dialog", { name: "Reset this subnet?" })).toHaveFocus();
  });

  it("doesn't hand the focus to the tile's strip on its way into the subnet's reset dialog (regression: the strip took it first)", async () => {
    renderMap();
    const canvas = await drawnCanvas();
    const strip = drawnStrip(serversTile);
    strip.focus();
    canvas.tileMenu(serversTile);
    const reset = await screen.findByRole("button", { name: /Reset this subnet/ });
    const stripFocused = vi.fn();
    strip.addEventListener("focus", stripFocused);

    fireEvent.click(reset);

    expect(stripFocused).not.toHaveBeenCalled();
  });

  it("opens a tile's menu inside the map when the tile reaches past its left and top (regression: a menu opened from the keyboard could sit off screen)", async () => {
    renderMap();
    const canvas = await drawnCanvas();
    vi.spyOn(document.querySelector(".nmv-canvas")!, "getBoundingClientRect").mockReturnValue(
      new DOMRect(100, 50, 800, 600),
    );

    canvas.tileMenu(serversTile, { clientX: 20, clientY: 10 });

    expect(await screen.findByRole("menu")).toHaveStyle({ left: "0px", top: "0px" });
  });

  it("says why a subnet's reset failed, and stays open", async () => {
    renderMap({ "POST /workspaces/:ws/map/reset-positions": reply(404, { detail: "The subnet was not found" }) });
    const canvas = await drawnCanvas();

    canvas.tileMenu(serversTile);
    fireEvent.click(await screen.findByRole("button", { name: /Reset this subnet/ }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Reset" }));

    expect(await within(screen.getByRole("dialog")).findByRole("alert")).toHaveTextContent("The subnet was not found");
  });
});

describe("network map: collapsing subnets", () => {
  it("draws every subnet in full on a map of up to 500 systems", async () => {
    renderMap({ "GET /workspaces/:ws/map": bigMap(500, 10) });

    expect(collapsedOn(await drawnCanvas())).toEqual([]);
  });

  it.each([
    ["more than 20 systems starts collapsed", 21, 30],
    ["of 20 systems starts in full", 20, 0],
  ])("on a map of more than 500 systems, a subnet %s", async (_case, size, collapsedSubnets) => {
    const map = bigMap(size * 30, 30);
    renderMap({ "GET /workspaces/:ws/map": map });

    const ids = collapsedOn(await drawnCanvas());

    expect(ids).toHaveLength(collapsedSubnets);
  });

  it("keeps a large map's subnets collapsed when an update brings it down to 500 systems (regression: merging duplicates expanded them all)", async () => {
    const large = bigMap(504, 24);
    const { updateLive } = renderMap({
      "GET /workspaces/:ws/map": loadsInTurn(large, { ...large, nodes: large.nodes.slice(4) }),
    });
    const canvas = await drawnCanvas();

    await updateLive();

    await waitFor(() => expect(canvas.called("setData")).toHaveLength(2));
    expect(collapsedOn(canvas)).toHaveLength(24);
  });

  it("keeps every subnet in full when an update takes the map past 500 systems (regression: crossing 500 collapsed them all)", async () => {
    const map = bigMap(500, 20);
    const { updateLive } = renderMap({ "GET /workspaces/:ws/map": loadsInTurn(map, withMore(map, 4)) });
    const canvas = await drawnCanvas();

    await updateLive();

    await waitFor(() => expect(canvas.called("setData")).toHaveLength(2));
    expect(collapsedOn(canvas)).toEqual([]);
  });

  it("keeps a subnet in full when an update grows it past 20 systems (regression: the 21st system collapsed it)", async () => {
    const map = bigMap(600, 30);
    const { updateLive } = renderMap({ "GET /workspaces/:ws/map": loadsInTurn(map, withMore(map, 1)) });
    const canvas = await drawnCanvas();

    await updateLive();

    await waitFor(() => expect(canvas.called("setData")).toHaveLength(2));
    expect(collapsedOn(canvas)).toEqual([]);
  });

  it("collapses a subnet of more than 20 systems that an update brings to a map of more than 500", async () => {
    const full = bigMap(21 * 30, 30);
    const { updateLive } = renderMap({
      "GET /workspaces/:ws/map": loadsInTurn({ ...full, nodes: full.nodes.slice(0, -21) }, full),
    });
    const canvas = await drawnCanvas();

    await updateLive();

    await waitFor(() => expect(canvas.called("setData")).toHaveLength(2));
    expect(collapsedOn(canvas)).toContain(subnetId(29));
  });

  it("collapses every subnet from the toolbar", async () => {
    renderMap();
    const canvas = await drawnCanvas();
    const subnetIds = [...new Set(recordedMap().nodes.flatMap((n) => (n.subnet_id ? [n.subnet_id] : [])))].sort();

    fireEvent.click(screen.getByRole("button", { name: "Collapse subnets" }));

    expect(collapsedOn(canvas)).toEqual(subnetIds);
  });

  it("remembers collapsing every subnet in this browser", async () => {
    renderMap();
    await drawnCanvas();
    const subnetIds = [...new Set(recordedMap().nodes.flatMap((n) => (n.subnet_id ? [n.subnet_id] : [])))].sort();

    fireEvent.click(screen.getByRole("button", { name: "Collapse subnets" }));

    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY)!) as { collapsed: string[] };
    expect(stored.collapsed.sort()).toEqual(subnetIds);
  });

  it("expands every subnet from the toolbar", async () => {
    renderMap();
    const canvas = await drawnCanvas();
    fireEvent.click(screen.getByRole("button", { name: "Collapse subnets" }));

    fireEvent.click(screen.getByRole("button", { name: "Expand subnets" }));

    expect(collapsedOn(canvas)).toEqual([]);
  });

  it("collapses a subnet from its tile", async () => {
    renderMap();
    const canvas = await drawnCanvas();

    canvas.toggleTile(serversTile);

    expect(collapsedOn(canvas)).toEqual([servers.id]);
  });

  it("expands a collapsed subnet from its summary", async () => {
    renderMap();
    const canvas = await drawnCanvas();
    canvas.toggleTile(serversTile);

    canvas.toggleTile({ ...serversTile, collapsed: true });

    expect(collapsedOn(canvas)).toEqual([]);
  });

  it("collapses a subnet from its tile's menu", async () => {
    renderMap();
    const canvas = await drawnCanvas();
    canvas.tileMenu(serversTile);

    fireEvent.click(within(await screen.findByRole("menu")).getByRole("button", { name: "Collapse subnet" }));

    expect(collapsedOn(canvas)).toEqual([servers.id]);
  });

  it("expands a collapsed subnet from its tile's menu", async () => {
    renderMap();
    const canvas = await drawnCanvas();
    canvas.toggleTile(serversTile);
    canvas.tileMenu({ ...serversTile, collapsed: true });

    fireEvent.click(within(await screen.findByRole("menu")).getByRole("button", { name: "Expand subnet" }));

    expect(collapsedOn(canvas)).toEqual([]);
  });

  it("keeps the viewer's own choice over the default the next time the map opens", async () => {
    const map = bigMap(21 * 30, 30);
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ collapsed: [], expanded: [subnetId(3)] }));

    renderMap({ "GET /workspaces/:ws/map": map });

    const ids = collapsedOn(await drawnCanvas());
    expect(ids).toHaveLength(29);
    expect(ids).not.toContain(subnetId(3));
  });

  it("disables the toolbar's control on a map with no subnets", async () => {
    renderMap({ "GET /workspaces/:ws/map": { ...recordedMap(), nodes: [{ ...dc, subnet_id: null }] } });
    await drawnCanvas();

    expect(screen.getByRole("button", { name: "Collapse subnets" })).toBeDisabled();
  });

  it("says when a search match is inside a collapsed subnet", async () => {
    renderMap();
    await drawnCanvas();
    fireEvent.click(screen.getByRole("button", { name: "Collapse subnets" }));

    fireEvent.change(screen.getByPlaceholderText(SEARCH), { target: { value: "DC-01" } });

    expect(await screen.findByText(/1 match is inside a collapsed/)).toBeInTheDocument();
  });

  it("tells the map a search match inside a collapsed subnet, so the subnet's summary is marked", async () => {
    renderMap();
    const canvas = await drawnCanvas();
    fireEvent.click(screen.getByRole("button", { name: "Collapse subnets" }));

    fireEvent.change(screen.getByPlaceholderText(SEARCH), { target: { value: "DC-01" } });

    expect(nth(canvas.called("highlight"), -1)).toEqual([[dc.id]]);
  });

  it("expands the subnets search matches are inside from the note, which then goes", async () => {
    renderMap();
    const canvas = await drawnCanvas();
    fireEvent.click(screen.getByRole("button", { name: "Collapse subnets" }));
    fireEvent.change(screen.getByPlaceholderText(SEARCH), { target: { value: "DC-01" } });

    fireEvent.click(await screen.findByRole("button", { name: "Expand it" }));

    expect(collapsedOn(canvas)).not.toContain(servers.id);
    expect(screen.queryByText(/inside (a )?collapsed/)).not.toBeInTheDocument();
  });

  it("puts the focus in the search box once the note's subnets are expanded (regression: the focus fell to the page)", async () => {
    renderMap();
    await drawnCanvas();
    fireEvent.click(screen.getByRole("button", { name: "Collapse subnets" }));
    fireEvent.change(screen.getByPlaceholderText(SEARCH), { target: { value: "DC-01" } });
    const expand = await screen.findByRole("button", { name: "Expand it" });
    expand.focus();

    fireEvent.click(expand);

    expect(screen.getByPlaceholderText(SEARCH)).toHaveFocus();
  });

  it("says how many of the selected systems are hidden in collapsed subnets", async () => {
    renderMap();
    const canvas = await drawnCanvas();
    canvas.click(dc, true);
    canvas.click(fs, true);
    canvas.click(hr, true);

    canvas.toggleTile(serversTile);

    expect(screen.getByText("3 systems selected")).toBeInTheDocument();
    expect(screen.getByText("· 2 hidden in collapsed subnets")).toBeInTheDocument();
  });

  it("says when one selected system is hidden in a collapsed subnet", async () => {
    renderMap();
    const canvas = await drawnCanvas();
    canvas.click(dc, true);
    canvas.click(hr, true);

    canvas.toggleTile(serversTile);

    expect(screen.getByText("· 1 hidden in a collapsed subnet")).toBeInTheDocument();
  });

  it("says nothing about hidden systems while every selected system shows", async () => {
    renderMap();
    const canvas = await drawnCanvas();

    canvas.click(dc, true);

    expect(screen.getByText("1 system selected")).toBeInTheDocument();
    expect(screen.queryByText(/hidden in/)).not.toBeInTheDocument();
  });

  it("still merges a selected system hidden in a collapsed subnet", async () => {
    renderMap();
    const canvas = await drawnCanvas();
    canvas.click(dc, true);
    canvas.click(fs, true);
    canvas.toggleTile(serversTile);

    fireEvent.click(screen.getByRole("button", { name: "Merge into…" }));

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("radio", { name: /DC-01/ })).toBeInTheDocument();
    expect(within(dialog).getByRole("radio", { name: /FS-01/ })).toBeInTheDocument();
  });

  it("says nothing about collapsed subnets when the matches show", async () => {
    renderMap();
    await drawnCanvas();

    fireEvent.change(screen.getByPlaceholderText(SEARCH), { target: { value: "DC-01" } });

    expect(screen.queryByText(/inside (a )?collapsed/)).not.toBeInTheDocument();
  });
});
