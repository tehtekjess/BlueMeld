import { beforeAll, describe, expect, it } from "vitest";
import { select } from "d3-selection";
import type { LabelBox, Layer, Layers, SimNode } from "./chartTypes";
import { boardNo, everything, namedGroup, obsByValue, recordedChart, stubSvgLayout } from "./chartTestKit";
import { collectBadges, renderBadges } from "./drawBadges";
import { renderEdgeLabels, renderEdges } from "./drawEdges";
import { renderGroupLabels, renderHulls } from "./drawGroups";
import { renderNodes } from "./drawNodes";
import { BADGE, BOARD, EDGE_LABEL_DY, GROUP_LABEL, OFFSCREEN } from "./geometry";
import { buildView } from "./model";
import { positionAll } from "./positions";

const SVGNS = "http://www.w3.org/2000/svg";

/** The recorded chart drawn with the real drawing functions; only the nodes in `placed` have a
 * simulation position. Unless `measured`, the group labels' widths are not known when positioning. */
function drawn(placed: Record<string, { x: number; y: number }>, measured = true) {
  const view = buildView(recordedChart(), everything);
  const svg = select(document.createElementNS(SVGNS, "svg"));
  const layer = (name: string): Layer => svg.append("g").attr("class", `lc-${name}`);
  const layers: Layers = {
    hulls: layer("hulls"),
    edges: layer("edges"),
    elabels: layer("elabels"),
    nodes: layer("nodes"),
    badges: layer("badges"),
    glabels: layer("glabels"),
  };
  const nodes = new Map<string, SimNode>(
    Object.entries(placed).map(([id, p]) => [id, { id, kind: "board", slot: p, loose: false, w: 0, h: 0, ...p }]),
  );
  const colors = new Map<string, string>();
  const labelBoxes = new Map<string, LabelBox>();
  renderNodes(layers.nodes, view, { nodes, colors, readOnly: false });
  renderEdges(layers.edges, view);
  renderEdgeLabels(layers.elabels, view);
  renderHulls(layers.hulls, view.groups, colors);
  renderGroupLabels(layers.glabels, view.groups, colors, labelBoxes);
  renderBadges(layers.badges, collectBadges(view, view.groups));
  const boxes = measured ? labelBoxes : new Map<string, LabelBox>();
  const reposition = (): void => positionAll({ layers, nodes, labelBoxes: boxes });
  reposition();
  return { svg: svg.node()!, labelBoxes: boxes, nodes, reposition };
}

/** A drawn element's datum: a node, line, group or badge. */
type Datum = Record<string, unknown>;

/** The drawn element bound to `match`. */
function boundTo(root: Element, selector: string, match: (d: Datum) => boolean): Element {
  const el = [...root.querySelectorAll(selector)].find((e) => match(select<Element, Datum>(e).datum()));
  if (!el) throw new Error(`Nothing drawn for ${selector}`);
  return el;
}

beforeAll(() => {
  stubSvgLayout();
});

const data = recordedChart();
const b1 = boardNo(data, 1);
const domain = obsByValue(data, "cdn-update-service.net");
const campaign = namedGroup(data);

describe("positioning the drawn chart", () => {
  it("moves a node to its simulation position, to a tenth of a unit", () => {
    const { svg } = drawn({ [b1.id]: { x: 12.345, y: -6.78 } });

    expect(boundTo(svg, "g.lc-node", (d) => d.id === b1.id).getAttribute("transform")).toBe("translate(12.3,-6.8)");
  });

  it("clears the position of a node the simulation no longer has", () => {
    const { svg, nodes, reposition } = drawn({ [b1.id]: { x: 12, y: 6 } });
    nodes.delete(b1.id);

    reposition();

    expect(boundTo(svg, "g.lc-node", (d) => d.id === b1.id).getAttribute("transform")).toBe("");
  });

  it("joins a line's ends to its two nodes", () => {
    const { svg } = drawn({ [b1.id]: { x: 10, y: 20 }, [domain.id]: { x: 210, y: -80 } });

    const line = boundTo(svg, "line", (d) => d.a === b1.id && d.b === domain.id);

    expect(["x1", "y1", "x2", "y2"].map((a) => line.getAttribute(a))).toEqual(["10", "20", "210", "-80"]);
  });

  it("ends a line at the origin while one of its nodes is not placed", () => {
    const { svg } = drawn({ [b1.id]: { x: 10, y: 20 } });

    const line = boundTo(svg, "line", (d) => d.a === b1.id && d.b === domain.id);

    expect(["x2", "y2"].map((a) => line.getAttribute(a))).toEqual(["0", "0"]);
  });

  it("puts a line's label in its middle, just below the line", () => {
    const { svg } = drawn({ [b1.id]: { x: 10, y: 20 }, [domain.id]: { x: 210, y: -80 } });

    const label = boundTo(svg, "text.lc-elabel", (d) => d.a === b1.id && d.b === domain.id);

    expect([label.getAttribute("x"), label.getAttribute("y")]).toEqual(["110", String(-30 + EDGE_LABEL_DY)]);
  });

  it("outlines a group round its members' padded boxes", () => {
    const { svg } = drawn({ [b1.id]: { x: 10, y: 20 } });

    const hull = boundTo(svg, "path", (d) => d.id === campaign.id);

    expect(hull.getAttribute("d")).toMatch(/^M/);
  });

  it("draws no outline while none of a group's members is placed", () => {
    const { svg } = drawn({});

    expect(boundTo(svg, "path", (d) => d.id === campaign.id).getAttribute("d")).toBe("");
  });

  it("puts a group's label above its top-left member and records where", () => {
    const { svg, labelBoxes } = drawn({ [b1.id]: { x: 300, y: 200 } });

    const label = boundTo(svg, "g.lc-glabel", (d) => d.id === campaign.id);

    const x = 300 - BOARD.width / 2 - GROUP_LABEL.offsetX;
    const y = 200 - BOARD.height / 2 - GROUP_LABEL.offsetY;
    expect(label.getAttribute("transform")).toBe(`translate(${x},${y})`);
    expect(labelBoxes.get(campaign.id)).toMatchObject({ x, y });
  });

  it("keeps a group's label off the canvas while none of its members is placed", () => {
    const { svg } = drawn({});

    expect(boundTo(svg, "g.lc-glabel", (d) => d.id === campaign.id).getAttribute("transform")).toBe(OFFSCREEN);
  });

  it("puts a question badge on its node's top-right corner", () => {
    const board4 = boardNo(data, 4);
    const { svg } = drawn({ [board4.id]: { x: 100, y: 50 } });

    const badge = boundTo(svg, "g.lc-qb", (d) => d.node === board4.id);

    const x = 100 + BOARD.width / 2 - BADGE.nodeInset;
    const y = 50 - BOARD.height / 2 + BADGE.nodeInset;
    expect(badge.getAttribute("transform")).toBe(`translate(${x},${y})`);
  });

  it("keeps a node's badge off the canvas while the node is not placed", () => {
    const { svg } = drawn({});

    expect(boundTo(svg, "g.lc-qb", (d) => d.node === boardNo(data, 4).id).getAttribute("transform")).toBe(OFFSCREEN);
  });

  it("puts a campaign's badge just right of its group label", () => {
    const { svg, labelBoxes } = drawn({ [b1.id]: { x: 300, y: 200 } });

    const badge = boundTo(svg, "g.lc-qb", (d) => d.node === `label:${campaign.id}`);

    const box = labelBoxes.get(campaign.id)!;
    expect(badge.getAttribute("transform")).toBe(
      `translate(${box.x! + box.width! + BADGE.labelGap},${box.y! + BADGE.labelDrop})`,
    );
  });

  it("puts a campaign's badge a default distance from a label it could not measure", () => {
    const { svg, labelBoxes } = drawn({ [b1.id]: { x: 300, y: 200 } }, false);

    const badge = boundTo(svg, "g.lc-qb", (d) => d.node === `label:${campaign.id}`);

    const box = labelBoxes.get(campaign.id)!;
    expect(badge.getAttribute("transform")).toBe(
      `translate(${box.x! + BADGE.labelWidthFallback + BADGE.labelGap},${box.y! + BADGE.labelDrop})`,
    );
  });

  it("keeps a campaign's badge off the canvas until its label is placed", () => {
    const { svg } = drawn({});

    expect(boundTo(svg, "g.lc-qb", (d) => d.node === `label:${campaign.id}`).getAttribute("transform")).toBe(OFFSCREEN);
  });
});
