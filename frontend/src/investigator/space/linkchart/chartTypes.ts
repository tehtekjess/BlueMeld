// Types shared by the link chart canvas modules: what the chart reports to its owner, the
// simulation's node and link records, and the d3 selections the modules pass to each other.

import type { SimulationLinkDatum, SimulationNodeDatum } from "d3-force";
import type { Selection } from "d3-selection";
import type { VEdge, VNode } from "./model";

/** What the person picked on the chart; the side panel shows its details. */
export interface ChartSelection {
  kind: "board" | "observable" | "group" | "suggestion";
  id: string;
}

/** How the chart reports what people do on it. The chart itself saves nothing. */
export interface LinkChartCallbacks {
  onSelect: (sel: ChartSelection | null) => void;
  /** A group's label in the overview was picked: select the group and take the camera to it, and
   * the keyboard focus too when it was picked with a key (`focus`). */
  onGoTo: (sel: ChartSelection, focus: boolean) => void;
  /** A node was dropped after a drag: pin it there (chart coordinates, rounded to whole units). */
  onPin: (id: string, x: number, y: number) => void;
  onUnpin: (id: string) => void;
  onExpand: (groupId: string) => void;
  /** A question badge was opened: its anchor key ("investigation:inv_…", "observable:…", "campaign:…"). */
  onQuestions: (anchor: string) => void;
}

/** A position in chart coordinates. */
export interface Point {
  x: number;
  y: number;
}

/** Pinned positions by node id. */
export type Pins = Readonly<Record<string, Point>>;

/** A node in the force simulation. `w` and `h` are its drawn size, set when it is drawn. */
export interface SimNode extends SimulationNodeDatum {
  id: string;
  kind: VNode["kind"];
  /** Where the layout pulls the node: its group's area, or its place on the shelf. */
  slot: Point;
  /** On the shelf (in no group): held firmly in its place there. */
  loose: boolean;
  w: number;
  h: number;
}

/** A link in the force simulation; suggested links are drawn but don't pull. */
export interface SimLink extends SimulationLinkDatum<SimNode> {
  kind: VEdge["kind"];
}

/** A question badge: on a node, or beside an expanded group's label (`node` is then `label:<group id>`). */
export interface Badge {
  key: string;
  node: string;
  open: number;
  total: number;
}

/** An expanded group's label box: its width when drawn, its corner after the last tick. */
export interface LabelBox {
  width?: number;
  x?: number;
  y?: number;
}

/** The chart's root `<svg>`. */
export type SvgRoot = Selection<SVGSVGElement, unknown, null, undefined>;

/** One drawing layer (`<g>`) inside the zoomed viewport. */
export type Layer = Selection<SVGGElement, unknown, null, undefined>;

/** The drawing layers, bottom to top. */
export interface Layers {
  hulls: Layer;
  edges: Layer;
  elabels: Layer;
  nodes: Layer;
  badges: Layer;
  glabels: Layer;
}

/** Elements joined to data inside a layer. */
export type Joined<E extends Element, D> = Selection<E, D, SVGGElement, unknown>;

/** A single element selected on its own, such as one node's `<g>` while it is drawn. */
export type Single<E extends Element> = Selection<E, unknown, null, undefined>;
