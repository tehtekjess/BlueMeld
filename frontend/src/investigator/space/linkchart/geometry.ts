// The link chart's sizes, offsets and force parameters, in SVG user units (pixels at zoom 1)
// unless the name says otherwise. Offsets inside a node are from its top-left corner; nodes are
// drawn centred on their simulation position. Colours live in linkchart-chart.css, not here.

import type { NodeKind, VEdge } from "./model";

const HALF = 0.5;

/** Half a length: nodes are drawn centred on their position. */
export function half(length: number): number {
  return length * HALF;
}

/** A simulation coordinate, or 0 before the simulation has placed the node (undefined or NaN). */
export function coord(value: number | undefined): number {
  return value === undefined || Number.isNaN(value) ? 0 : value;
}

/** Off the canvas: where a label or badge goes while it has nothing to sit next to. */
export const OFFSCREEN = "translate(-9999,-9999)";

/** A board card. */
export const BOARD = Object.freeze({
  width: 220,
  height: 76,
  radius: 10,
  textX: 14,
  headY: 18,
  statusX: 40,
  titleY: 39,
  theoryY: 60,
  titleChars: 27,
  theoryChars: 32,
  stripe: Object.freeze({ top: 8, width: 4, inset: 16, radius: 2 }),
  /** The confidence pill, at the top right. */
  confidence: Object.freeze({ fromRight: 60, top: 7, width: 50, height: 15, radius: 7.5, textX: 25, textY: 11 }),
});

/** An observable pill; its width follows its text. */
export const OBSERVABLE = Object.freeze({
  height: 28,
  radius: 14,
  textY: 4,
  textX: 12,
  gap: 8,
  extraWidth: 34,
  valueChars: 34,
  typeWidthFallback: 30,
  valueWidthFallback: 90,
});

/** A collapsed group: a card with a second card stacked behind it. */
export const GROUP_NODE = Object.freeze({
  width: 260,
  height: 72,
  radius: 12,
  stackOffset: 7,
  textX: 14,
  nameY: 22,
  metaY: 40,
  statusY: 57,
  nameChars: 30,
});

/** The label above an expanded group's outline. */
export const GROUP_LABEL = Object.freeze({
  height: 40,
  radius: 8,
  textX: 12,
  nameY: 17,
  metaY: 32,
  nameChars: 44,
  textWidthFallback: 120,
  padding: 24,
  /** How far the label sits left of, and above, the group's top-left node. */
  offsetX: 16,
  offsetY: 46,
});

/** The "NEW" tag on a node's top-left corner. */
export const NEW_TAG = Object.freeze({ insetX: 10, raise: 9, width: 34, height: 15, radius: 4, textX: 17, textY: 11 });

/** The pin dot in a node's bottom-right corner. */
export const PIN = Object.freeze({ radius: 3.2, inset: 9 });

/** A question badge. */
export const BADGE = Object.freeze({
  radius: 9,
  textY: 3.5,
  /** On a node: how far in from its top-right corner. */
  nodeInset: 2,
  /** Beside a group label: the gap to its right, and the drop from its top. */
  labelGap: 4,
  labelDrop: 4,
  labelWidthFallback: 200,
});

/** The outline round an expanded group's members. */
export const HULL = Object.freeze({ padding: 24, curveAlpha: 0.6, minPoints: 3 });

/** How far an edge label sits below the middle of its line. */
export const EDGE_LABEL_DY = 3;

/** The force simulation. Distances in user units; strengths as d3-force takes them. */
export const FORCES = Object.freeze({
  linkDistance: Object.freeze<Record<VEdge["kind"], number>>({ obs: 150, rel: 110, link: 210, sugg: 150 }),
  linkStrength: Object.freeze<Record<VEdge["kind"], number>>({ obs: 0.5, rel: 0.5, link: 0.25, sugg: 0.5 }),
  charge: Object.freeze<Record<NodeKind, number>>({ board: -780, group: -900, observable: -320 }),
  /** Boards and groups collide as circles of this radius; observables by their width. */
  collideRadius: Object.freeze({ board: 120, group: 145 }),
  observableCollidePadding: 16,
  collideIterations: 2,
  pullX: 0.09,
  pullY: 0.14,
});

/** How the simulation runs: the first layout settles at once; later changes animate. */
export const SIMULATION = Object.freeze({
  animateAlpha: 0.5,
  settleAlpha: 1,
  settleTicks: 320,
  releaseAlpha: 0.3,
  dragAlphaTarget: 0.2,
  restAlphaTarget: 0,
});

/**
 * Where nodes are pulled: a square cell per group, packed in rows largest first, and the shelf of
 * loose nodes underneath. A cell grows with the square root of what the group holds, as a force
 * layout spreads it, so a big group doesn't spill over its neighbours.
 */
export const LAYOUT = Object.freeze({
  minCell: 560,
  cellPerMember: 290,
  /** The rows are about this much wider than the cells are tall in all: a screen is wide. */
  aspect: 1.5,
  /** New nodes start near their slot, spread by up to this much. */
  jitterX: 90,
  jitterY: 70,
});

/** The shelf: nodes that connect to nothing, in rows under the groups, inside a labelled frame. */
export const SHELF = Object.freeze({
  colWidth: 260,
  rowHeight: 120,
  /** From the bottom of the groups' cells to the frame. */
  gapY: 60,
  /** Round the rows, inside the frame; the top has room for the label. */
  padding: 30,
  paddingTop: 64,
  radius: 16,
  labelX: 20,
  nameY: 30,
  metaY: 48,
  /** A loose node is held in its place, pushes others only a little, and keeps a smaller berth. */
  pull: 0.8,
  charge: -40,
  collideRadius: 56,
});

/**
 * Zoom limits and steps (scale factors). Below `farBelow` the chart hides its small text; below
 * `overviewBelow` it hides the text in nodes and names each group at a size that can be read.
 * A zoom button or a double-click zooms by `step`.
 */
export const ZOOM = Object.freeze({ min: 0.2, max: 3, farBelow: 0.62, overviewBelow: 0.45, step: 1.25 });

/** A group's name when zoomed out to the overview: drawn at screen size, the largest groups first. */
export const OVERVIEW_LABEL = Object.freeze({
  height: 40,
  radius: 8,
  textX: 12,
  nameY: 17,
  metaY: 32,
  nameChars: 34,
  padding: 24,
  textWidthFallback: 140,
  /** Labels closer than this (pixels) count as overlapping; the smaller group's label is left out. */
  gap: 6,
});

/** A press that moves less than this is a click, not a drag (pixels). */
export const DRAG_CLICK_DISTANCE = 4;

/**
 * Fitting the chart to its box: margins round the nodes in screen pixels (the top one clears the
 * banners), room above the top nodes for their group's label in chart units, the largest scale,
 * and the animation.
 */
export const CAMERA = Object.freeze({
  marginX: 40,
  marginTop: 80,
  marginBottom: 40,
  labelRoom: 50,
  maxScale: 1.3,
  fill: 0.94,
  durationMs: 450,
  easeExponent: 3,
  /** Going to something found or picked in the panel: at least this scale, so its text can be read. */
  revealScale: 1,
  /** A double-click's zoom, shorter than a fit. */
  stepMs: 220,
});
