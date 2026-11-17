// A generated network for the map's scale tests: thousands of systems in subnet tiles, with events lines, TTP report
// lines and edges between them, laid out on a grid the way the column layout spaces them (a cell 80 world units
// square). Deterministic: the same arguments always give the same map.
import type { Band, MapData, MapEdge, MapLine, MapNode, MapWorld, NodeState, Subnet } from "../types";
import { HALF } from "./canvasModel";

/** The scale test's sizes: systems, subnets, and lines and edges between them. */
export interface ScaleSize {
  systems: number;
  subnets: number;
  /** Events lines and TTP report lines, alternately. */
  lines: number;
  edges: number;
}

/** About the scale test's largest network: 2,000 systems in 120 subnets. */
export const LARGE: ScaleSize = Object.freeze({ systems: 2000, subnets: 120, lines: 600, edges: 800 });

/** The world a generated network is drawn in: about the size the layout gives 2,000 systems. */
export const SCALE_WORLD: MapWorld = {
  width: 8100,
  height: 5600,
  bands: [
    { band: "red", x0: 0, x1: 900 },
    { band: "grey", x0: 900, x1: 1800 },
    { band: "blue", x0: 1800, x1: 8100 },
  ],
};

/** How the generator spreads things out. */
const GEN = Object.freeze({
  cell: 80,
  tileGap: 120,
  top: 120,
  /** The second grey subnet's tile starts this far down grey space. */
  greyDrop: 1800,
  /** Addresses per /24 the generator fills. */
  hostsPerBlock: 250,
  /** Every n-th system is a finance workstation, and every m-th is in two investigations. */
  financeEvery: 7,
  boardsEvery: 11,
  boards: 2,
  eventsUpTo: 5,
  /** The strides that pick a line's or an edge's two systems, pseudo-randomly. */
  strideA: 7919,
  strideB: 104_729,
  offsetB: 13,
  eventsUpToPerLine: 9,
  connectionsUpTo: 4,
});
const STATES: readonly NodeState[] = ["untouched", "untouched", "touched", "compromised", "contained"];
/** The edges' kinds, by turns: a stored trust, a link (both dashed) and a connection. */
const EDGE_KINDS = ["trust", "link", "connection"] as const;
const ID_DIGITS = Object.freeze({ system: 5, subnet: 4 });
/** The first blue subnet: subnet 0 is red, subnet 1 grey (and the last one grey too). */
const FIRST_BLUE = 2;

/** The id of the n-th generated system, subnet. */
export const systemId = (n: number): string => `sys_gen_${String(n).padStart(ID_DIGITS.system, "0")}`;
export const subnetId = (n: number): string => `sub_gen_${String(n).padStart(ID_DIGITS.subnet, "0")}`;

function bandOf(s: number, subnets: number): Band {
  if (s === 0) return "red";
  if (s === 1 || s === subnets - 1) return "grey";
  return "blue";
}

/** Where the s-th tile's grid starts, in world units: blue tiles in rows across blue space, red and grey in theirs. */
function tileOrigin(s: number, band: Band, size: number): [number, number] {
  const column = SCALE_WORLD.bands.find((b) => b.band === band) ?? { x0: 0, x1: SCALE_WORLD.width };
  const span = Math.ceil(Math.sqrt(size)) * GEN.cell + GEN.tileGap;
  const perRow = Math.max(1, Math.floor((column.x1 - column.x0) / span));
  const i = band === "blue" ? s - FIRST_BLUE : 0;
  const drop = band === "grey" && s > 1 ? GEN.greyDrop : 0;
  return [column.x0 + GEN.tileGap * HALF + (i % perRow) * span, GEN.top + Math.floor(i / perRow) * span + drop];
}

function systemsOf(size: ScaleSize): MapNode[] {
  const per = Math.ceil(size.systems / size.subnets);
  const side = Math.ceil(Math.sqrt(per));
  return Array.from({ length: size.systems }, (_, n) => {
    const s = Math.floor(n / per);
    const band = bandOf(s, size.subnets);
    const [x0, y0] = tileOrigin(s, band, per);
    const i = n % per;
    return {
      id: systemId(n),
      label: `WKS-${String(n).padStart(ID_DIGITS.system, "0")}`,
      kind: "host",
      device_type: "workstation",
      band,
      subnet_id: subnetId(s),
      role: n % GEN.financeEvery === 0 ? "Finance workstation" : "Workstation",
      identifiers: [`10.${s}.${Math.floor(i / GEN.hostsPerBlock)}.${i % GEN.hostsPerBlock}`],
      x: (x0 + (i % side) * GEN.cell) / SCALE_WORLD.width,
      y: (y0 + Math.floor(i / side) * GEN.cell) / SCALE_WORLD.height,
      investigations: n % GEN.boardsEvery === 0 ? GEN.boards : 0,
      events: n % GEN.eventsUpTo,
      state: STATES[n % STATES.length],
    } satisfies MapNode;
  });
}

function subnetsOf(size: ScaleSize): Subnet[] {
  return Array.from({ length: size.subnets }, (_, s) => {
    const band = bandOf(s, size.subnets);
    return { id: subnetId(s), cidr: `10.${s}.0.0/16`, name: `Subnet ${s}`, band, is_blue: band === "blue" };
  });
}

/** A pseudo-random pair of distinct systems for the k-th line or edge (fixed strides, so it is deterministic). */
function pair(k: number, systems: number): [string, string] {
  const a = (k * GEN.strideA) % systems;
  const b = (k * GEN.strideB + GEN.offsetB) % systems;
  return [systemId(a), systemId(b === a ? (b + 1) % systems : b)];
}

/** The lines' layers, taken in turn. */
const LINE_LAYERS = ["events", "ttp"] as const;

function linesOf(size: ScaleSize): MapLine[] {
  return Array.from({ length: size.lines }, (_, k): MapLine => {
    const [from, to] = pair(k, size.systems);
    if (LINE_LAYERS[k % LINE_LAYERS.length] === "events") {
      const count = (k % GEN.eventsUpToPerLine) + 1;
      return { layer: "events", from, to, count, kinds: ["connection"], investigations: [] };
    }
    return { layer: "ttp", from, to, key: `GEN-${k}`, attack_id: "T1021", technique_name: "Remote Services" };
  });
}

function edgesOf(size: ScaleSize): MapEdge[] {
  return Array.from({ length: size.edges }, (_, k) => {
    const [from, to] = pair(k + size.lines, size.systems);
    const kind = EDGE_KINDS[k % EDGE_KINDS.length] ?? "connection";
    return { id: `edge_gen_${k}`, from, to, kind, count: (k % GEN.connectionsUpTo) + 1 };
  });
}

/** A generated network of `size`, in `SCALE_WORLD`. */
export function generatedMap(size: ScaleSize = LARGE): MapData {
  return {
    nodes: systemsOf(size),
    world: SCALE_WORLD,
    edges: edgesOf(size),
    lines: linesOf(size),
    subnets: subnetsOf(size),
  };
}
