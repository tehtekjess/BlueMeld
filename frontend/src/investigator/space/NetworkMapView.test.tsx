import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { Keyframes, MapLine, MapNode } from "@shared/types";
import { nth, reply } from "../../test/render";
import replayFixture from "../../test/fixtures/api/workspace-replay.json";
import mergeSuggestions from "../../test/fixtures/api/workspace-merge-suggestions.json";
import {
  drawnCanvas,
  linesOf,
  me,
  recordedInvestigations,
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

const lockedNode = () => recordedMap().nodes.find((n) => n.band_locked)!;
const location = () => screen.getByRole("status", { name: "Location" });
const dc = system("DC-01");
const fs = system("FS-01");

async function openMenu(node: MapNode = lockedNode()): Promise<HTMLElement> {
  (await drawnCanvas()).rightClick(node);
  return screen.findByRole("menu", { name: `${node.label} actions` });
}

/** Selects systems for a merge from their right-click menus. */
async function select(...nodes: MapNode[]): Promise<FakeMapCanvas> {
  const canvas = await drawnCanvas();
  for (const n of nodes) {
    canvas.rightClick(n);
    fireEvent.click(within(await screen.findByRole("menu")).getByRole("button", { name: "Select for merge" }));
  }
  return canvas;
}

describe("network map", () => {
  it("gives the map the organization's words for its boards, for the tooltips", async () => {
    const labels = { ...me.org.labels, investigation: "Case", investigations: "Cases" };
    renderMap({}, { ...me, org: { ...me.org, labels } });

    const canvas = await drawnCanvas();

    expect(canvas.opts.investigationNouns).toEqual({ one: "case", many: "cases" });
  });

  it("says when the map is capped instead of drawing nothing (regression: empty above 2,000 systems)", async () => {
    renderMap({ "GET /workspaces/:ws/map": { ...recordedMap(), truncated: { shown: 2000, total: 2400 } } });
    expect(
      await screen.findByText(/The map shows 2,000 of 2,400 systems: those with events or TTP reports first/),
    ).toBeInTheDocument();
  });

  it("shows a failed load as an error, not as an empty map", async () => {
    renderMap({ "GET /workspaces/:ws/map": reply(500, { detail: "Database is down" }) });
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Database is down");
    expect(screen.queryByText("The network map is empty")).not.toBeInTheDocument();
  });

  it("shows a spinner while the map loads", () => {
    renderMap({ "GET /workspaces/:ws/map": () => new Promise(() => undefined) });

    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("loads the map again with Try again", async () => {
    let loads = 0;
    renderMap({ "GET /workspaces/:ws/map": () => (++loads > 1 ? recordedMap() : reply(503, { detail: "Busy" })) });

    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));

    expect((await drawnCanvas()).called("setData")[0]).toEqual([recordedMap()]);
  });

  it("says how to fill an empty map", async () => {
    renderMap({ "GET /workspaces/:ws/map": { ...recordedMap(), nodes: [], lines: [], edges: [] } });

    expect(await screen.findByText("The network map is empty")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Environment" })[0]).toHaveAttribute("href", `/w/${wsId}/environment`);
  });

  it("draws the systems and the TTP report lines, not the events, at first", async () => {
    renderMap();

    const canvas = await drawnCanvas();

    expect(canvas.called("setLines")[0]).toEqual([
      recordedMap().lines,
      { ttp: true, events: false, actorFilter: null },
    ]);
  });

  it("closes the right-click menu on Escape and on a click outside it", async () => {
    renderMap();
    await openMenu();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    await openMenu();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("shows a hand-set band and offers to make it automatic again", async () => {
    const node = lockedNode();
    const { api } = renderMap({ "PATCH /systems/:id": { ...node, band: "grey", band_locked: false } });
    const menu = await openMenu(node);
    expect(menu).toHaveTextContent(`${node.band} space, set by hand`);
    fireEvent.click(within(menu).getByRole("button", { name: /Back to automatic space/ }));
    await waitFor(() => expect(api.called(`PATCH /systems/${node.id}`)).toHaveLength(1));
    expect(api.called(`PATCH /systems/${node.id}`)[0]?.body).toEqual({ band_locked: false });
    expect(await screen.findByText(`${node.label} follows the subnets again: grey space`)).toBeInTheDocument();
  });

  it("keeps the loaded replay's title when the scope switch moves, and links boards and evidence", async () => {
    const kf = structuredClone(replayFixture) as unknown as Keyframes;
    const last = nth(kf.steps, -1).card;
    last.evidence_thumbs = [{ ...nth(last.evidence_thumbs, 0), kind: "image" }];
    const { onReplayChange } = renderMap({ "GET /workspaces/:ws/ttp-reports": [], "GET /replay": kf });
    await screen.findByRole("button", { name: "Replay" });
    fireEvent.click(screen.getByRole("button", { name: "Replay" }));
    expect(await screen.findByText("Blue team replay (draft)")).toBeInTheDocument();
    await waitFor(() => expect(onReplayChange).toHaveBeenLastCalledWith(true));
    fireEvent.click(screen.getByRole("tab", { name: "One board" }));
    expect(screen.getByText("Blue team replay (draft)")).toBeInTheDocument(); // not "Draft replay": nothing new was loaded
    fireEvent.click(screen.getByRole("button", { name: "Last step" }));
    const board = last.investigation!;
    const thumb = nth(last.evidence_thumbs, 0);
    const link = await screen.findByRole("link", { name: `#${board.number} ${board.title}` });
    expect(link).toHaveAttribute("href", `/app/w/${wsId}/i/${board.id}`);
    expect(screen.getByRole("img", { name: thumb.caption })).toHaveAttribute(
      "src",
      `/v1/evidence/${thumb.id}/download?inline=true`,
    );
  });

  it("uses plain words when the organization has no labels", async () => {
    renderMap({}, { ...me, org: { ...me.org, labels: { ...me.org.labels, management: "", workspace: "" } } });
    await drawnCanvas();

    expect(screen.getByText("dashed: not yet with Management")).toBeInTheDocument();
    expect(screen.getByText(/or this workspace over a date range/)).toBeInTheDocument();
  });

  it("goes back to the map from the replay", async () => {
    const { onReplayChange } = renderMap();
    fireEvent.click(await screen.findByRole("button", { name: "Replay" }));

    fireEvent.click(await screen.findByRole("button", { name: "Back to the map" }));

    expect(await screen.findByRole("button", { name: "Replay" })).toBeInTheDocument();
    await waitFor(() => expect(onReplayChange).toHaveBeenLastCalledWith(false));
  });
});

describe("network map: a system's menu", () => {
  it("opens the system", async () => {
    const { panel } = renderMap();
    const menu = await openMenu(dc);

    fireEvent.click(within(menu).getByRole("button", { name: "Open system" }));

    expect(panel.open).toHaveBeenCalledWith(dc.id);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("moves a system to another band, saying it stays there", async () => {
    const { api } = renderMap({ "PATCH /systems/:id": { ...dc, band: "grey", band_locked: true } });
    const menu = await openMenu(dc);

    expect(within(menu).getByRole("button", { name: /Move to blue space/ })).toBeDisabled();
    fireEvent.click(within(menu).getByRole("button", { name: /Move to grey space/ }));

    expect(
      await screen.findByText(/DC-01 moved to grey space. It stays there when subnets change/),
    ).toBeInTheDocument();
    expect(api.called(`PATCH /systems/${dc.id}`)[0]?.body).toEqual({ band: "grey" });
  });

  it.each([
    ["moving it to another band", /Move to red space/, "Only the team may reclassify"],
    ["making its band automatic", /Back to automatic space/, "The subnets are being rebuilt"],
  ])("says why %s failed", async (_case, button, detail) => {
    const node = lockedNode();
    renderMap({ "PATCH /systems/:id": reply(403, { detail }) });

    fireEvent.click(within(await openMenu({ ...node, band: "grey" })).getByRole("button", { name: button }));

    expect(await screen.findByText(detail)).toBeInTheDocument();
  });

  it("offers no automatic band to a system whose band follows its subnet", async () => {
    renderMap();

    const menu = await openMenu(dc);

    expect(within(menu).queryByRole("button", { name: /Back to automatic space/ })).not.toBeInTheDocument();
  });

  it("closes on a click on the empty map", async () => {
    renderMap();
    await openMenu(dc);

    (await drawnCanvas()).clickBackground();

    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });
});

describe("network map: selecting and merging", () => {
  it("selects a system for a merge, and deselects it", async () => {
    renderMap();

    await select(dc);
    expect(screen.getByText("1 system selected")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Merge into…" })).toBeDisabled();
    fireEvent.click(within(await openMenu(dc)).getByRole("button", { name: "Deselect" }));

    expect(screen.queryByText(/selected/)).not.toBeInTheDocument();
  });

  it("selects with shift-click, and opens a system with a plain click", async () => {
    const { panel } = renderMap();
    const canvas = await drawnCanvas();

    canvas.click(dc, true);
    canvas.click(fs, true);
    canvas.click(dc);

    expect(screen.getByText("2 systems selected")).toBeInTheDocument();
    expect(panel.open).toHaveBeenCalledWith(dc.id);
    expect(nth(canvas.called("setSelected"), -1)).toEqual([[dc.id, fs.id]]);
  });

  it("merges the selected systems into the one kept, and clears the selection", async () => {
    const { api } = renderMap({ "POST /systems/:id/merge": {} });
    await select(dc, fs);

    fireEvent.click(screen.getByRole("button", { name: "Merge into…" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("radio", { name: /FS-01/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Merge 1 into FS-01" }));

    expect(await screen.findByText("DC-01 merged into FS-01")).toBeInTheDocument();
    expect(api.called(`POST /systems/${fs.id}/merge`)[0]?.body).toEqual({ system_ids: [dc.id] });
    expect(screen.queryByText(/selected/)).not.toBeInTheDocument();
  });

  it("clears the selection with Clear and with Escape", async () => {
    renderMap();
    await select(dc);

    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.queryByText(/selected/)).not.toBeInTheDocument();
    await select(fs);
    fireEvent.keyDown(window, { key: "Escape" });

    expect(screen.queryByText(/selected/)).not.toBeInTheDocument();
  });

  it("leaves the selection to Escape in an open dialog", async () => {
    renderMap();
    await select(dc, fs);
    fireEvent.click(screen.getByRole("button", { name: "Merge into…" }));

    fireEvent.keyDown(window, { key: "Escape" });

    expect(screen.getByText("2 systems selected")).toBeInTheDocument();
  });

  it("drops a system from the selection when it leaves the map", async () => {
    const without = { ...recordedMap(), nodes: recordedMap().nodes.filter((n) => n.id !== dc.id) };
    let loads = 0;
    renderMap({ "GET /workspaces/:ws/map": () => (++loads > 1 ? without : recordedMap()), "PATCH /systems/:id": fs });
    await select(dc, fs);

    fireEvent.click(within(await openMenu(fs)).getByRole("button", { name: /Move to grey space/ }));

    expect(await screen.findByText("1 system selected")).toBeInTheDocument();
  });

  it("saves the positions of systems dragged on the map", async () => {
    const { api } = renderMap({ "PUT /workspaces/:ws/map/positions": {} });

    (await drawnCanvas()).dragEnd([{ node_id: dc.id, x: 0.4, y: 0.7 }]);

    await waitFor(() => expect(api.called(`PUT /workspaces/${wsId}/map/positions`)).toHaveLength(1));
    expect(api.called(`PUT /workspaces/${wsId}/map/positions`)[0]?.body).toEqual({
      positions: [{ system_id: dc.id, x: 0.4, y: 0.7 }],
    });
  });

  it("says why positions were not saved", async () => {
    renderMap({ "PUT /workspaces/:ws/map/positions": reply(409, { detail: "The layout is being reset" }) });

    (await drawnCanvas()).dragEnd([{ node_id: dc.id, x: 0.4, y: 0.7 }]);

    expect(await screen.findByText("The layout is being reset")).toBeInTheDocument();
  });
});

describe("network map: lines", () => {
  const single = linesOf("events").find((l) => l.investigations?.length === 1)!;
  const shared: MapLine = {
    ...single,
    count: 3,
    kinds: ["auth", "movement"],
    investigations: [nth(recordedInvestigations, 0).id, "inv_elsewhere"],
  };
  const ttpLine = linesOf("ttp").find((l) => l.from)!;

  it("opens the board behind an events line", async () => {
    renderMap();

    (await drawnCanvas()).clickLine(single);

    await waitFor(() => expect(location()).toHaveTextContent(`/w/${wsId}/i/${nth(single.investigations!, 0)}`));
  });

  it("lets the person pick among the boards that drew an events line", async () => {
    renderMap();
    (await drawnCanvas()).clickLine(shared);

    const dialog = await screen.findByRole("dialog");

    const inv = nth(recordedInvestigations, 0);
    expect(dialog).toHaveTextContent(`${recordedMap().nodes.find((n) => n.id === shared.from)?.label} → `);
    expect(dialog).toHaveTextContent("3 events: Authentication, Lateral movement");
    expect(within(dialog).getByRole("link", { name: "Open the board" })).toHaveAttribute(
      "href",
      `/w/${wsId}/i/inv_elsewhere`,
    );
    fireEvent.click(within(dialog).getByRole("link", { name: `#${inv.number} ${inv.title}` }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(location()).toHaveTextContent(`/w/${wsId}/i/${inv.id}`);
  });

  it("titles the boards of an events line merged between collapsed subnets with the places it joins (regression: it named one of its lines' systems)", async () => {
    renderMap();
    (await drawnCanvas()).clickLine({ ...shared, ends: ["Finance · 10.4.2.0/24", "Servers · 10.4.1.0/24"] });

    const dialog = await screen.findByRole("dialog");

    expect(within(dialog).getByRole("heading")).toHaveTextContent("Finance · 10.4.2.0/24 → Servers · 10.4.1.0/24");
  });

  it("names a line's unknown ends and kinds as best it can", async () => {
    renderMap();

    (await drawnCanvas()).clickLine({ ...shared, from: null, to: "sys_gone", count: 0, kinds: ["beaconing"] });

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("? → ");
    expect(dialog).toHaveTextContent("1 event: beaconing");
  });

  it("opens a TTP report on its board", async () => {
    const { api } = renderMap();

    (await drawnCanvas()).clickLine(ttpLine);

    await waitFor(() =>
      expect(location()).toHaveTextContent(`/w/${wsId}/i/${ttpLine.investigation_id}?ttp=${ttpLine.ttp_id}`),
    );
    expect(api.calls.filter((c) => c.path.startsWith("/ttp-reports/"))).toHaveLength(0);
  });

  it("asks which board a TTP report is on when the list hasn't loaded it", async () => {
    const { api } = renderMap({
      "GET /workspaces/:ws/ttp-reports": [],
      "GET /ttp-reports/:id": { investigation_id: ttpLine.investigation_id },
    });

    (await drawnCanvas()).clickLine(ttpLine);

    await waitFor(() => expect(location()).toHaveTextContent(`?ttp=${ttpLine.ttp_id}`));
    expect(api.called(`GET /ttp-reports/${ttpLine.ttp_id}`)).toHaveLength(1);
  });

  it("says why a TTP report could not be opened", async () => {
    renderMap({
      "GET /workspaces/:ws/ttp-reports": [],
      "GET /ttp-reports/:id": reply(404, { detail: "The report was withdrawn" }),
    });

    (await drawnCanvas()).clickLine(ttpLine);

    expect(await screen.findByText("The report was withdrawn")).toBeInTheDocument();
    expect(location()).toHaveTextContent(/^\/$/);
  });

  it("does nothing for a TTP line without a report", async () => {
    const { api } = renderMap();

    (await drawnCanvas()).clickLine({ ...ttpLine, ttp_id: undefined });

    expect(location()).toHaveTextContent(/^\/$/);
    expect(api.calls.filter((c) => c.path.startsWith("/ttp-reports/"))).toHaveLength(0);
  });
});

describe("network map: toolbar", () => {
  it("finds systems by name, address or role, and brings them into view", async () => {
    renderMap();
    const canvas = await drawnCanvas();

    fireEvent.change(screen.getByPlaceholderText("Find a system, address, or role"), {
      target: { value: " WKS-FIN " },
    });

    const ids = [system("WKS-FIN-03").id, system("WKS-FIN-07").id];
    // the matching systems, whatever order the map lists them in
    const sorted = (call: unknown[]) => [...(call[0] as string[])].sort();
    expect(sorted(nth(canvas.called("highlight"), -1))).toEqual([...ids].sort());
    expect(sorted(nth(canvas.called("fit"), -1))).toEqual([...ids].sort());
  });

  it("keeps the camera where it is when the map loads again with the same matches (regression: every update re-fitted it)", async () => {
    const moved = {
      ...recordedMap(),
      nodes: recordedMap().nodes.map((n) => (n.id === fs.id ? { ...n, band: "grey" } : n)),
    };
    let loads = 0;
    renderMap({ "GET /workspaces/:ws/map": () => (++loads > 1 ? moved : recordedMap()), "PATCH /systems/:id": fs });
    const canvas = await drawnCanvas();
    fireEvent.change(screen.getByPlaceholderText("Find a system, address, or role"), { target: { value: "WKS-FIN" } });
    expect(canvas.called("fit")).toHaveLength(1);

    fireEvent.click(within(await openMenu(fs)).getByRole("button", { name: /Move to grey space/ }));

    await waitFor(() => expect(canvas.called("setData")).toHaveLength(2));
    expect(canvas.called("fit")).toHaveLength(1);
  });

  it("brings the matches into view again when an update changes which systems match", async () => {
    const fin7 = system("WKS-FIN-07");
    const added = { ...fin7, id: "sys_new_finance", label: "WKS-FIN-09" };
    let loads = 0;
    const map = () => (++loads > 1 ? { ...recordedMap(), nodes: [...recordedMap().nodes, added] } : recordedMap());
    renderMap({ "GET /workspaces/:ws/map": map, "PATCH /systems/:id": fs });
    const canvas = await drawnCanvas();
    fireEvent.change(screen.getByPlaceholderText("Find a system, address, or role"), { target: { value: "WKS-FIN" } });

    fireEvent.click(within(await openMenu(fs)).getByRole("button", { name: /Move to grey space/ }));

    await waitFor(() => expect(canvas.called("fit")).toHaveLength(2));
    expect(nth(canvas.called("fit"), -1)[0]).toContain(added.id);
  });

  it("brings the matches into view again for a new search, even when it finds the same systems", async () => {
    renderMap();
    const canvas = await drawnCanvas();
    const box = screen.getByPlaceholderText("Find a system, address, or role");
    fireEvent.change(box, { target: { value: "WKS-FIN" } });

    fireEvent.change(box, { target: { value: "WKS-FIN-0" } });

    expect(canvas.called("fit")).toHaveLength(2);
  });

  it("highlights nothing when the search finds nothing or is cleared", async () => {
    renderMap();
    const canvas = await drawnCanvas();
    const box = screen.getByPlaceholderText("Find a system, address, or role");

    fireEvent.change(box, { target: { value: "no-such-host" } });
    expect(nth(canvas.called("highlight"), -1)).toEqual([[]]);
    fireEvent.change(box, { target: { value: "" } });

    expect(nth(canvas.called("highlight"), -1)).toEqual([[]]);
    expect(canvas.called("fit")).toEqual([]);
  });

  it("marks the search's matches on the map drawn again after a replay (regression: the new map was never told the search)", async () => {
    renderMap();
    const before = await drawnCanvas();
    fireEvent.change(screen.getByPlaceholderText("Find a system, address, or role"), { target: { value: "DC-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Replay" }));
    const back = await screen.findByRole("button", { name: "Back to the map" });

    fireEvent.click(back);

    const after = await drawnCanvas();
    expect(after).not.toBe(before);
    expect(nth(after.called("highlight"), -1)).toEqual([[dc.id]]);
  });

  it("brings the search's matches into view on the map drawn again after a replay (regression: the new map was never told the search)", async () => {
    renderMap();
    await drawnCanvas();
    fireEvent.change(screen.getByPlaceholderText("Find a system, address, or role"), { target: { value: "DC-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Replay" }));
    const back = await screen.findByRole("button", { name: "Back to the map" });

    fireEvent.click(back);

    expect(nth((await drawnCanvas()).called("fit"), -1)).toEqual([[dc.id]]);
  });

  it("switches the line layers, and remembers them", async () => {
    renderMap();
    const canvas = await drawnCanvas();

    fireEvent.click(screen.getByRole("checkbox", { name: "TTP reports" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /^Events/ }));

    expect(nth(canvas.called("setLines"), -1)[1]).toEqual({ ttp: false, events: true, actorFilter: null });
    expect(JSON.parse(localStorage.getItem("bluemeld.map.layers") ?? "null")).toEqual({ ttp: false, events: true });
    expect(screen.getByRole("combobox", { name: "Threat actor" })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: /^Events/ }).parentElement).toHaveTextContent(
      String(linesOf("events").length),
    );
  });

  it("shows one threat actor's lines, from the list or its chip", async () => {
    const spider = linesOf("ttp").find((l) => l.actor?.name === "INVOICE SPIDER")!.actor!;
    renderMap();
    const canvas = await drawnCanvas();

    fireEvent.change(screen.getByRole("combobox", { name: "Threat actor" }), { target: { value: spider.id } });
    expect(nth(canvas.called("setLines"), -1)[1]).toMatchObject({ actorFilter: spider.id });
    fireEvent.click(screen.getByTitle("Show every actor"));

    expect(nth(canvas.called("setLines"), -1)[1]).toMatchObject({ actorFilter: null });
    fireEvent.click(screen.getByTitle(`Only ${spider.name}`));
    expect(nth(canvas.called("setLines"), -1)[1]).toMatchObject({ actorFilter: spider.id });
  });

  it("hides the actor chips without TTP report lines", async () => {
    renderMap({ "GET /workspaces/:ws/map": { ...recordedMap(), lines: linesOf("events") } });
    await drawnCanvas();

    expect(screen.queryByText(/dashed: not yet with/)).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Threat actor" })).not.toBeInTheDocument();
  });

  it("zooms and fits the map", async () => {
    renderMap();
    const canvas = await drawnCanvas();

    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    fireEvent.click(screen.getByRole("button", { name: "Fit all" }));

    expect(canvas.called("zoomBy")).toEqual([[1.3], [1 / 1.3]]);
    expect(nth(canvas.called("fit"), -1)).toEqual([null]);
  });

  it("starts a new system in the system panel", async () => {
    const { panel } = renderMap();
    await drawnCanvas();

    fireEvent.click(screen.getByRole("button", { name: "System" }));

    expect(panel.create).toHaveBeenCalled();
  });

  it("lists possible duplicates, and opens one of them", async () => {
    const pair = nth(mergeSuggestions, 0);
    const { panel } = renderMap({ "GET /workspaces/:ws/systems/merge-suggestions": mergeSuggestions });
    await drawnCanvas();

    fireEvent.click(screen.getByRole("button", { name: "Find duplicates" }));
    fireEvent.click(await screen.findByRole("button", { name: nth(pair.systems, 0).label }));

    expect(panel.open).toHaveBeenCalledWith(nth(pair.systems, 0).id);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
