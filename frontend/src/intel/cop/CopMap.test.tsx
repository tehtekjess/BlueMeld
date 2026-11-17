import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { failOnce, mockApi, nth, reply } from "../../test/render";
import threatActors from "../../test/fixtures/api/threat-actors.json";
import type { ActorRef, MapData, MapNode } from "@shared/types";
import { LAYER_LABEL } from "./constants";
import { copRoutes, fieldControl, map, renderCop, systems } from "./copTestKit";

const pending = () => new Promise<never>(() => undefined);
/** Longer than any camera move on the map. */
const CAMERA_MOVE_MS = 1000;
const canvas = () => screen.findByRole("group", { name: "Network map" });
const side = () => screen.getByRole("complementary");
const lines = map.lines ?? [];
const nodeOf = (pred: (n: MapNode) => boolean): MapNode => map.nodes.find(pred)!;
const dc = nth(map.nodes, 0);
const dcSystem = systems.find((s) => s.id === dc.id)!;
const spider = nth(lines, 0).actor!;
const other = threatActors.find((a) => !a.is_default && a.id !== spider.id)!;
const sprayer: ActorRef = { id: other.id, name: other.name, is_default: other.is_default };
/** The recorded map with its first actor line drawn by a second actor. */
const twoActors: MapData = { ...map, lines: lines.map((l, i) => (i === 0 ? { ...l, actor: sprayer } : l)) };

/** Open the COP map (the default tab) and wait for the canvas. */
async function openMap(routes: Record<string, unknown> = {}) {
  const api = mockApi(copRoutes(routes));
  renderCop();
  return { api, svg: await canvas() };
}

/** Click a system on the canvas, by its label. */
function pick(svg: HTMLElement, label: string) {
  fireEvent.click(within(svg).getByText(label));
}

describe("COP map: states", () => {
  it("shows Loading while the map loads", async () => {
    mockApi(copRoutes({ "GET /cop/map": pending }));
    renderCop();

    expect(await screen.findByText("Loading…")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Network map" })).not.toBeInTheDocument();
  });

  it("shows the reason and Try again when the map fails (regression KD-20)", async () => {
    mockApi(copRoutes({ "GET /cop/map": reply(500, { detail: "Server error" }) }));
    renderCop();

    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the COP");
    expect(error).toHaveTextContent("Server error");
    expect(within(error).getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("loads the map again on Try again (regression KD-20)", async () => {
    const api = mockApi(copRoutes({ "GET /cop/map": failOnce(map) }));
    renderCop();
    const error = await screen.findByTestId("load-error");

    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await canvas()).toBeInTheDocument();
    expect(api.called("GET /cop/map")).toHaveLength(2);
  });

  it("says the COP is empty, and how to fill it, when it has no systems", async () => {
    await openMap({ "GET /cop/map": { ...map, nodes: [], edges: [], lines: [] } });

    expect(screen.getByText("The COP is empty")).toBeInTheDocument();
    expect(screen.getByText(/Build it from a CMDB CSV/)).toBeInTheDocument();
    expect(side()).toHaveTextContent("0 COP systems · 0 accepted TTP lines");
    expect(side()).toHaveTextContent("No accepted TTP reports land on COP systems yet");
  });
});

describe("COP map: legend and filters", () => {
  it("counts the systems and accepted TTP lines, and lists each actor with its lines", async () => {
    await openMap();

    expect(side()).toHaveTextContent(`${map.nodes.length} COP systems · ${lines.length} accepted TTP lines`);
    const actor = within(side()).getByRole("button", { name: spider.name });
    expect(actor.closest("li")).toHaveTextContent(`${spider.name}${lines.length}`);
    expect(screen.queryByText("The COP is empty")).not.toBeInTheDocument();
  });

  it("shows one actor's lines when its name is clicked in the legend, and all again on a second click", async () => {
    await openMap({ "GET /cop/map": twoActors });
    const filter = screen.getByRole("combobox", { name: "Actor filter" });

    fireEvent.click(within(side()).getByRole("button", { name: spider.name }));
    expect(filter).toHaveValue(spider.id);
    expect(side()).toHaveTextContent(`${lines.length - 1} accepted TTP lines`);

    fireEvent.click(within(side()).getByRole("button", { name: spider.name }));
    expect(filter).toHaveValue("");
    expect(side()).toHaveTextContent(`${lines.length} accepted TTP lines`);
  });

  it("offers every actor once in the filter, after 'All actors' with the total", async () => {
    await openMap({ "GET /cop/map": twoActors });

    const options = within(screen.getByRole("combobox", { name: "Actor filter" })).getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual([
      `All actors (${lines.length} lines)`,
      sprayer.name,
      spider.name,
    ]);
  });

  it("counts only the chosen actor's lines when it is picked in the filter", async () => {
    await openMap({ "GET /cop/map": twoActors });

    fireEvent.change(screen.getByRole("combobox", { name: "Actor filter" }), { target: { value: sprayer.id } });

    expect(side()).toHaveTextContent("1 accepted TTP lines");
  });

  it("disables the actor filter while the actor TTP layer is off", async () => {
    await openMap();

    fireEvent.click(screen.getByRole("checkbox", { name: LAYER_LABEL.actor_ttps }));

    expect(screen.getByRole("combobox", { name: "Actor filter" })).toBeDisabled();
  });

  const redNode: MapNode = { ...dc, id: "csys_red", label: "C2-203.0.113.44", layer: "red_infra", band: "red" };
  const bareNode: MapNode = { ...dc, id: "csys_bare", label: "NO-LAYER-01", layer: undefined };
  it.each([
    ["red infrastructure", LAYER_LABEL.red_infra, redNode],
    ["baseline (a system without a layer)", LAYER_LABEL.baseline, bareNode],
  ])("takes the %s systems off the map when that layer is turned off", async (_layer, checkbox, node) => {
    const { svg } = await openMap({ "GET /cop/map": { ...map, nodes: [...map.nodes, node] } });
    expect(within(svg).getByText(node.label)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("checkbox", { name: checkbox }));

    expect(within(svg).queryByText(node.label)).not.toBeInTheDocument();
  });

  const role = dc.role!.toLowerCase();
  const ip = nth(dcSystem.identifiers, 1).value;
  it.each([
    ["label", dc.label.toLowerCase()],
    ["role", role],
    ["identifier", ip],
  ])("highlights the systems whose %s matches the search", async (_what, search) => {
    const { svg } = await openMap();

    fireEvent.change(screen.getByRole("textbox", { name: "Find a system" }), { target: { value: search } });

    expect(within(svg).getByText(dc.label).closest("g")).toHaveClass("hl");
    expect(within(svg).getByText(nth(map.nodes, 1).label).closest("g")).not.toHaveClass("hl");
  });

  it("matches identifiers the map sends as plain strings", async () => {
    const plain: MapNode = { ...dc, id: "csys_plain", label: "PLAIN-01", role: "", identifiers: ["10.9.9.9"] };
    const { svg } = await openMap({ "GET /cop/map": { ...map, nodes: [...map.nodes, plain] } });

    fireEvent.change(screen.getByRole("textbox", { name: "Find a system" }), { target: { value: "10.9.9.9" } });

    expect(within(svg).getByText(plain.label).closest("g")).toHaveClass("hl");
  });

  it("removes the highlight when the search is cleared", async () => {
    const { svg } = await openMap();
    const box = screen.getByRole("textbox", { name: "Find a system" });
    fireEvent.change(box, { target: { value: dc.label } });

    fireEvent.change(box, { target: { value: "  " } });

    expect(within(svg).getByText(dc.label).closest("g")).not.toHaveClass("hl");
  });
});

describe("COP map: the picked system", () => {
  it("shows the picked system's facts, identifiers and linked team systems", async () => {
    const { svg } = await openMap();

    pick(svg, dc.label);

    const panel = side();
    expect(panel).toHaveTextContent("baseline");
    expect(panel).toHaveTextContent(`Role${dc.role}`);
    expect(panel).toHaveTextContent(`Owner${dc.owner}`);
    expect(panel).toHaveTextContent(`Criticality${dc.criticality}`);
    expect(panel).toHaveTextContent(dcSystem.identifiers.map((i) => i.value).join(", "));
    expect(panel).toHaveTextContent(dcSystem.linked.map((l) => `${l.label} · ${l.workspace_name}`).join(""));
    expect(within(panel).queryByText("Zone")).not.toBeInTheDocument(); // the sample's zone is empty
  });

  it.each([["compromised"], ["contained"]])("marks a %s system with its state", async (state) => {
    const node = nodeOf((n) => n.state === state);
    const { svg } = await openMap();

    pick(svg, node.label);

    expect(within(side()).getByText(state)).toHaveClass("badge");
  });

  it("labels a picked red-infrastructure system so", async () => {
    const red: MapNode = { ...dc, id: "csys_red", label: "C2-203.0.113.44", layer: "red_infra", band: "red" };
    const { svg } = await openMap({ "GET /cop/map": { ...map, nodes: [...map.nodes, red] } });

    pick(svg, red.label);

    expect(within(side()).getByText("red infrastructure")).toBeInTheDocument();
  });

  it("says when no team system is linked to the picked system", async () => {
    const unlinked = systems.map((s) => (s.id === dc.id ? { ...s, linked: [] } : s));
    const { svg } = await openMap({ "GET /cop/systems": unlinked });

    pick(svg, dc.label);

    expect(within(side()).getByText("Not linked to any team system.")).toBeInTheDocument();
  });

  it("says the COP systems failed to load, not that nothing is linked, with Try again reloading them", async () => {
    const { api, svg } = await openMap({ "GET /cop/systems": failOnce(systems) });
    pick(svg, dc.label);
    const error = await within(side()).findByTestId("load-error");
    expect(within(side()).queryByText("Not linked to any team system.")).not.toBeInTheDocument();

    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await within(side()).findByRole("button", { name: "Edit" })).toBeInTheDocument();
    expect(api.called("GET /cop/systems")).toHaveLength(2);
  });

  it("offers no Edit for a system missing from the COP systems list", async () => {
    const { svg } = await openMap({ "GET /cop/systems": [] });

    pick(svg, dc.label);

    expect(within(side()).getByText(dc.label)).toBeInTheDocument();
    expect(within(side()).queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
  });

  it("opens the picked system's dialog with its values on Edit", async () => {
    const { svg } = await openMap();
    pick(svg, dc.label);

    fireEvent.click(await within(side()).findByRole("button", { name: "Edit" }));

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: `Edit ${dc.label}` })).toBeInTheDocument();
    expect(fieldControl(dialog, "Role")).toHaveValue(dcSystem.role);
  });

  it("goes back to the legend when the map background is clicked", async () => {
    const { svg } = await openMap();
    pick(svg, dc.label);

    fireEvent.click(svg);

    expect(within(side()).getByText("Legend")).toBeInTheDocument();
  });
});

describe("COP map: canvas tools", () => {
  /** The map is drawn in an SVG group whose transform is the camera: its scale and offset. */
  const viewport = (svg: HTMLElement) => svg.querySelector(".nm-viewport")!;
  /** Give every SVG a layout size; jsdom has none, and the camera reads it. */
  const svgSize = (dim: "width" | "height", value: number) =>
    Object.defineProperty(SVGSVGElement.prototype, dim, { configurable: true, get: () => ({ baseVal: { value } }) });

  beforeEach(() => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 800, 600));
    svgSize("width", 800);
    svgSize("height", 600);
    // the frame clock: each frame arrives after the camera move's end, so a move lands in one frame
    vi.stubGlobal("requestAnimationFrame", (step: FrameRequestCallback) =>
      setTimeout(() => step(performance.now() + CAMERA_MOVE_MS), 0),
    );
  });
  afterEach(() => {
    Reflect.deleteProperty(SVGSVGElement.prototype, "width");
    Reflect.deleteProperty(SVGSVGElement.prototype, "height");
  });

  it.each([
    ["Zoom in", "translate(-120,-90) scale(1.3)"],
    ["Zoom out", "scale(0.769"],
  ])("%s rescales the map about its middle", async (button, transform) => {
    const { svg } = await openMap();

    fireEvent.click(screen.getByRole("button", { name: button }));

    await waitFor(() => expect(viewport(svg).getAttribute("transform")).toContain(transform));
  });

  it("Fit frames the whole map", async () => {
    const { svg } = await openMap();
    expect(viewport(svg)).not.toHaveAttribute("transform");

    fireEvent.click(screen.getByRole("button", { name: "Fit" }));

    await waitFor(() => expect(viewport(svg).getAttribute("transform")).toMatch(/^translate\(.+\) scale\(.+\)$/));
  });
});
