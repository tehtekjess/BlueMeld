// Everything the map draws from its systems' positions, kept in step with them: subnet tiles (a collapsed subnet's as
// one summary node), host frames, the stored edges and the computed lines. `draw` rebuilds it all; `moved` redraws
// only the shapes that follow the systems a drag moved (canvasRedraw.ts).

import type { MapEdge, MapLine, MapNode, NodeState, Subnet } from "../types";
import {
  DEFAULT_WORLD,
  HALF,
  NODE,
  shortLabel,
  SUBNET_TILE,
  TRIM,
  worldPos,
  type Anchor,
  type World,
} from "./canvasModel";
import type { Layers } from "./canvasDraw";
import { drawEdges, drawHostFrames, subnetTileRect } from "./canvasLayout";
import { drawLines, type ClickedLine, type LineOptions } from "./canvasLines";
import { RedrawIndex } from "./canvasRedraw";
import { stateCounts, summaryId } from "./canvasCollapse";
import { drawSummary, markSummary, placeSummary, summaryTrim, type SummaryEl } from "./canvasSummary";
import { drawTile, placeTile, TILE_PARTS, tileModels, type Box, type TileModel, type TilePart } from "./canvasTiles";
import { tileSubnets } from "./subnetTiles";

/** What the scene is drawn from. */
export interface SceneData {
  nodes: readonly MapNode[];
  subnets: readonly Subnet[];
  edges: readonly MapEdge[];
  world: World;
  /** The subnets drawn as one summary node each. */
  collapsed: ReadonlySet<string>;
}

/** What the scene asks of the map it is drawn on. */
export interface SceneHooks {
  /** A system as it is now (a drag moves it). */
  nodeAt: (id: string) => MapNode | undefined;
  stateOf: (n: MapNode) => NodeState;
  onLineClick?: (line: ClickedLine, ev: MouseEvent) => void;
  /** Make a tile's handles, its collapse button or its summary work; absent where the map can't be arranged. */
  bindTile?: (target: SVGElement, tile: TileModel, part: TilePart) => void;
}

const GROUPS = Object.freeze({ tiles: "tiles", frames: "frames", edges: "edges", lines: "lines" });

interface Summary {
  el: SummaryEl;
  tile: TileModel;
}

/** The map's tiles, frames, edges and lines. */
export class MapScene {
  private readonly redraws = new RedrawIndex(Object.values(GROUPS));
  private data: SceneData = { nodes: [], subnets: [], edges: [], world: DEFAULT_WORLD, collapsed: new Set() };
  private lines: readonly MapLine[] = [];
  private lineOpts: LineOptions = {};
  /** The summary each system inside a collapsed tile is drawn as. */
  private summaryOf = new Map<string, Summary>();
  private summaries: Summary[] = [];
  /** Each tile's parts the keyboard can focus, by tile key, so a redraw can give the focus back. */
  private focusable = new Map<string, Partial<Record<TilePart, SVGElement>>>();

  constructor(
    private readonly layers: Layers,
    private readonly hooks: SceneHooks,
  ) {}

  /** Draw everything again from `data`. */
  draw(data: SceneData): void {
    this.data = data;
    this.drawTiles();
    this.drawFrames();
    this.drawEdges();
    this.drawLines();
  }

  /** Draw these computed lines (only the lines). */
  setLines(lines: readonly MapLine[], opts: LineOptions): void {
    this.lines = lines;
    this.lineOpts = opts;
    this.drawLines();
  }

  /** Redraw what follows these systems, and the summaries they are drawn as; returns how many shapes. */
  moved(ids: ReadonlySet<string>): number {
    const due = new Set(ids);
    for (const id of ids) {
      const s = this.summaryOf.get(id);
      if (s) due.add(s.el.id);
    }
    return this.redraws.run(due);
  }

  /** Whether a system is inside a collapsed tile, so its summary stands for it. */
  isHidden(id: string): boolean {
    return this.summaryOf.has(id);
  }

  /** Mark each summary with how many of its systems are among `highlighted`. */
  markMatches(highlighted: ReadonlySet<string>): void {
    for (const s of this.summaries) {
      markSummary(s.el, highlighted.size ? s.tile.memberIds.filter((id) => highlighted.has(id)).length : 0);
    }
  }

  // ---- tiles and summaries ---------------------------------------------------------------

  private members(tile: TileModel): MapNode[] {
    return tile.memberIds.map(this.hooks.nodeAt).filter((n): n is MapNode => n !== undefined);
  }

  private drawTiles(): void {
    const focused = this.focusedPart();
    this.layers.subnets.replaceChildren();
    this.layers.summaries.replaceChildren();
    this.redraws.clear(GROUPS.tiles);
    this.summaryOf = new Map();
    this.summaries = [];
    this.focusable = new Map();
    for (const tile of tileModels(this.data.nodes, this.data)) {
      if (tile.collapsed) this.drawSummaryOf(tile);
      else this.drawTileOf(tile);
    }
    if (focused) this.refocus(focused);
  }

  /** The tile part that has the keyboard focus, if one does. */
  private focusedPart(): { key: string; part: TilePart } | null {
    const active = this.layers.subnets.ownerDocument.activeElement;
    for (const [key, parts] of this.focusable) {
      for (const part of TILE_PARTS) if (parts[part] === active) return { key, part };
    }
    return null;
  }

  /** Give the focus back to the same part of the tile drawn again: its summary once it collapsed, its label strip
   * once it expanded. */
  private refocus({ key, part }: { key: string; part: TilePart }): void {
    const parts = this.focusable.get(key);
    (parts?.[part] ?? parts?.summary ?? parts?.handle)?.focus({ preventScroll: true });
  }

  /** Remember a part of `tile` the keyboard can focus. */
  private canFocus(tile: TileModel, part: TilePart, target: SVGElement | null): void {
    if (!target) return;
    this.focusable.set(tile.key, { ...this.focusable.get(tile.key), [part]: target });
  }

  /** The rectangle a tile takes (or would take, expanded), where its systems are now. */
  private boxOf(tile: TileModel): Box {
    const label = shortLabel(tile.label, SUBNET_TILE.labelMaxChars);
    return subnetTileRect(this.members(tile), label, this.data.world);
  }

  private drawTileOf(tile: TileModel): void {
    const bind = this.hooks.bindTile;
    const el = drawTile(this.layers.subnets, tile, { interactive: !!bind });
    const place = (): void => placeTile(el, this.boxOf(tile));
    place();
    this.redraws.add(GROUPS.tiles, tile.memberIds, place);
    if (!bind) return;
    for (const handle of [el.strip, el.edge]) if (handle) bind(handle, tile, "handle");
    if (el.toggle) bind(el.toggle, tile, "toggle");
    this.canFocus(tile, "handle", el.strip);
    this.canFocus(tile, "toggle", el.toggle);
  }

  /** A collapsed tile's summary, in the middle of the rectangle the tile would take, and no larger. */
  private drawSummaryOf(tile: TileModel): void {
    const counts = stateCounts(this.members(tile).map(this.hooks.stateOf));
    const content = { id: summaryId(tile.key), label: tile.label, count: tile.count, counts, colour: tile.colour };
    const el = drawSummary(this.layers.summaries, { ...content, interactive: !!this.hooks.bindTile }, this.boxOf(tile));
    const summary = { el, tile };
    const place = (): void => {
      const b = this.boxOf(tile);
      placeSummary(el, [b.x + b.width * HALF, b.y + b.height * HALF]);
    };
    place();
    this.redraws.add(GROUPS.tiles, tile.memberIds, place);
    this.summaries.push(summary);
    for (const id of tile.memberIds) this.summaryOf.set(id, summary);
    if (!this.hooks.bindTile) return;
    this.hooks.bindTile(el.g, tile, "summary");
    this.canFocus(tile, "summary", el.g);
  }

  // ---- what ends at systems ----------------------------------------------------------------

  /** Where a line or edge to this system ends: its summary when its tile is collapsed, else its badge. */
  private anchorAt(id: string | null): Anchor | undefined {
    if (!id) return undefined;
    const s = this.summaryOf.get(id);
    if (s) return summaryAnchor(s);
    const n = this.hooks.nodeAt(id);
    if (!n) return undefined;
    const world = this.data.world;
    const nodeAt = this.hooks.nodeAt;
    return {
      id,
      label: n.label,
      isSummary: false,
      half: [NODE.radius, NODE.radius],
      band: n.band,
      at: () => worldPos(nodeAt(id) ?? n, world),
      trim: () => TRIM,
    };
  }

  private drawFrames(): void {
    this.redraws.clear(GROUPS.frames);
    const subnetOf = tileSubnets(this.data.nodes);
    drawHostFrames(this.layers.frames, this.data.nodes, {
      world: this.data.world,
      nodeAt: this.hooks.nodeAt,
      tileOf: (id) => subnetOf.get(id) ?? null,
      anchorAt: (id) => this.anchorAt(id),
      follow: (ids, redraw) => this.redraws.add(GROUPS.frames, ids, redraw),
    });
  }

  private drawEdges(): void {
    this.redraws.clear(GROUPS.edges);
    drawEdges({ live: this.layers.edges, static: this.layers.static }, this.data.edges, {
      anchorAt: (id) => this.anchorAt(id),
      follow: (ids, redraw) => this.redraws.add(GROUPS.edges, ids, redraw),
    });
  }

  private drawLines(): void {
    this.redraws.clear(GROUPS.lines);
    drawLines(this.layers.lines, {
      lines: this.lines,
      opts: this.lineOpts,
      anchorAt: (id) => this.anchorAt(id),
      onLineClick: this.hooks.onLineClick,
      follow: (ids, redraw) => this.redraws.add(GROUPS.lines, ids, redraw),
    });
  }
}

function summaryAnchor({ el, tile }: Summary): Anchor {
  return {
    id: el.id,
    label: tile.label,
    isSummary: true,
    half: [el.width * HALF, el.height * HALF],
    band: tile.band,
    at: () => el.centre,
    trim: (from) => summaryTrim(el, from),
  };
}
