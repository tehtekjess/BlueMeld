// Framework-free network map renderer (SVG + d3-zoom/d3-drag). One canvas, three columns:
// red-space | grey-space | blue-space, each grouped by subnet. Used by the live network map, the
// play-mode player, and the standalone HTML replay. The model and layout maths live in
// canvasModel.ts; what follows the systems' positions (subnet tiles, collapsed subnets' summaries,
// host frames, edges and lines) in canvasScene.ts; the nodes in canvasDraw.ts; play mode in
// canvasPlay.ts; the tooltip in canvasTooltip.ts; how much is drawn for what the camera shows in canvasView.ts; the
// pointer handling in canvasInteraction.ts, and moving systems together in canvasDrag.ts.

import { select, type Selection } from "d3-selection";
import { zoomIdentity, type ZoomBehavior, type ZoomTransform } from "d3-zoom";
import type { Band, MapEdge, MapLine, MapNode, MapWorld, NodeState, Subnet } from "../types";
import {
  centreOf,
  DEFAULT_WORLD,
  fitBounds,
  fitTransform,
  keepView,
  mapWorld,
  minScale,
  numberOr,
  recencyHeat,
  sameWorld,
  shortLabel,
  worldPos,
  ZOOM,
  zoomAbout,
  type Point,
  type Viewport,
  type World,
} from "./canvasModel";
import {
  buildDefs,
  buildLayers,
  createNodeElements,
  drawBands,
  drawCountBadge,
  drawNodeBody,
  el,
  heatHalo,
  MARK_CLASS,
  nodeAriaLabel,
  nodeClass,
  placeNode,
  type Layers,
  type NodeEl,
} from "./canvasDraw";
import type { ClickedLine, LineOptions } from "./canvasLines";
import { PlayLayer } from "./canvasPlay";
import { MapTip, type InvestigationNouns } from "./canvasTooltip";
import {
  attachDrag,
  bindBackground,
  bindNodeEvents,
  bindTileEvents,
  CameraTween,
  makeZoom,
  prefersReducedMotion,
  type MenuPoint,
} from "./canvasInteraction";
import { moveBy, movedShares, startMove, type GroupMove, type NodePosition } from "./canvasDrag";
import { MapScene } from "./canvasScene";
import { tileRef, type TileModel, type TilePart, type TileRef } from "./canvasTiles";
import { MapView, type ViewSystem } from "./canvasView";
import { deviceOf } from "./devices";

export type { ClickedLine, LineOptions } from "./canvasLines";
export type { NodePosition } from "./canvasDrag";
export type { TileRef } from "./canvasTiles";
export type { MenuPoint } from "./canvasInteraction";

export interface CanvasOptions {
  /** Pan and zoom (on unless false). */
  interactive?: boolean;
  /** Arrange the map: drag systems (every selected system together, when the one grabbed is selected) and subnet
   * tiles by their label strip, border or summary. */
  draggable?: boolean;
  /** A click, or Enter or Space on a focused node. */
  onNodeClick?: (node: MapNode, ev: MouseEvent | KeyboardEvent) => void;
  onNodeContext?: (node: MapNode, ev: MouseEvent) => void;
  /** After a drag: where every system it moved is now, to save in one go. */
  onNodeDragEnd?: (moved: NodePosition[]) => void;
  onBackgroundClick?: () => void;
  onLineClick?: (line: ClickedLine, ev: MouseEvent) => void;
  /** A tile's menu: a right-click on its label strip, border, collapse button or summary, or Enter on its strip. */
  onTileMenu?: (tile: TileRef, at: MenuPoint) => void;
  /** A tile's collapse button, or a click or Enter on its summary: collapse or expand its subnet. */
  onTileToggle?: (tile: TileRef) => void;
  bandTitles?: Partial<Record<Band, string>>;
  /** A tooltip on hover (on unless false). */
  tooltip?: boolean;
  /** The words the tooltip counts a system's boards in (`investigationNouns(labels)`); "investigation(s)" by default. */
  investigationNouns?: InvestigationNouns;
  /** Screen pixels reserved at the top for overlays. */
  insetTop?: number;
  /** And on the right (the device key). */
  insetRight?: number;
}

/** The network map: create it in a container, give it data, and drive it. */
export class NetworkCanvas {
  readonly root: HTMLDivElement;
  readonly svg: SVGSVGElement;
  private readonly viewport: SVGGElement;
  private readonly layers: Layers;
  private readonly scene: MapScene;
  /** How much of the map is drawn for what the camera shows. */
  private readonly view: MapView;
  private readonly play: PlayLayer;
  private readonly zoom: ZoomBehavior<SVGSVGElement, unknown>;
  private readonly sel: Selection<SVGSVGElement, unknown, null, undefined>;
  private readonly camera: CameraTween;
  private transform: ZoomTransform = zoomIdentity;
  private readonly nodes = new Map<string, NodeEl>();
  private edges: MapEdge[] = [];
  private subnets: Subnet[] = [];
  private states: Record<string, NodeState> = {};
  private readonly tip: MapTip | null;
  private readonly opts: CanvasOptions;
  private readonly resizeObs: ResizeObserver;
  private highlighted = new Set<string>();
  private selected = new Set<string>();
  private collapsed: ReadonlySet<string> = new Set<string>();
  private fittedOnce = false;
  private hasData = false;
  /** The world the map is drawn in: the data's own, else the smallest. */
  private world: World = DEFAULT_WORLD;
  /** The drag under way and the offset it has reached (none before it first moves), so new data drawn meanwhile keeps
   * its systems where the pointer has them. */
  private drag: { move: GroupMove; offset: Point | null } | null = null;
  private readonly reduceMotion = prefersReducedMotion();

  constructor(container: HTMLElement, opts: CanvasOptions = {}) {
    this.opts = { interactive: true, tooltip: true, ...opts };
    this.root = document.createElement("div");
    this.root.className = "nm-root";
    container.appendChild(this.root);
    // A group, not an image: its system nodes are focusable controls, which an image would hide.
    this.svg = el("svg", { class: "nm-svg", role: "group", "aria-label": "Network map" });
    this.root.appendChild(this.svg);
    buildDefs(this.svg);
    this.viewport = el("g", { class: "nm-viewport" }, this.svg);
    this.layers = buildLayers(this.viewport);
    this.play = new PlayLayer({ layers: this.layers, at: (id) => this.at(id), reduceMotion: this.reduceMotion });
    this.view = new MapView(this.root, {
      systems: () => this.viewSystems(),
      moveTo: (c) =>
        this.camera.moveTo(this.transform, zoomIdentity.translate(c.x, c.y).scale(c.k), !this.reduceMotion),
    });
    this.scene = new MapScene(this.layers, {
      nodeAt: (id) => this.nodeData(id),
      stateOf: (n) => this.stateOf(n),
      onLineClick: this.opts.onLineClick,
      bindTile: this.opts.draggable ? (target, tile, part) => this.bindTile(target, tile, part) : undefined,
    });
    drawBands(this.layers.bands, this.opts.bandTitles, this.world);
    this.sel = select(this.svg);
    this.zoom = makeZoom({ isInteractive: () => this.opts.interactive === true, onZoom: this.onZoom.bind(this) });
    // d3's own double-click zoom goes: bindBackground steps the zoom on every click after the first in quick
    // succession, and leaves systems and handles alone
    this.sel.call(this.zoom).on("dblclick.zoom", null);
    bindBackground(this.svg, () => this.opts, this.zoomBy.bind(this));
    this.svg.addEventListener("focusin", (e) => this.view.focused(e.target));
    this.tip = this.opts.tooltip ? new MapTip(this.root, this.opts.investigationNouns) : null;
    this.camera = new CameraTween((t) => this.zoom.transform(this.sel, t));
    this.resizeObs = new ResizeObserver(() => this.onResize());
    this.resizeObs.observe(this.root);
  }

  /** Stop observing and animating, and remove the map from the page. */
  destroy(): void {
    this.resizeObs.disconnect();
    this.camera.cancel();
    this.view.destroy();
    this.root.remove();
  }

  // ---- setup --------------------------------------------------------------------------

  /** A person's wheel, drag or pinch stops the camera move in progress, which would otherwise undo it frame by frame. */
  private onZoom(t: ZoomTransform, byPerson: boolean): void {
    if (byPerson) this.camera.cancel();
    this.transform = t;
    this.view.moved(t);
    this.viewport.setAttribute("transform", t.toString());
    this.tip?.hide();
  }

  private onResize(): void {
    const r = this.root.getBoundingClientRect();
    if (!r.width || !r.height) return;
    this.svg.setAttribute("width", String(r.width));
    this.svg.setAttribute("height", String(r.height));
    this.zoom.extent([
      [0, 0],
      [r.width, r.height],
    ]);
    this.view.resized(this.screen(r));
    this.applyZoomLimits(r);
    if (!this.fittedOnce) {
      this.fittedOnce = true;
      this.fit(null, false);
    }
  }

  // ---- data ---------------------------------------------------------------------------

  /** A node's position in world units. */
  pos(n: { x: number; y: number }): [number, number] {
    return worldPos(n, this.world);
  }

  /** The screen the camera frames, with the room kept for overlays. */
  private screen(r: DOMRect): Viewport {
    const insetTop = numberOr(this.opts.insetTop, 0);
    return { width: r.width, height: r.height, insetTop, insetRight: numberOr(this.opts.insetRight, 0) };
  }

  /** Zoom out no further than it takes to see the whole world. */
  private applyZoomLimits(r: DOMRect): void {
    this.zoom.scaleExtent([minScale(this.world, this.screen(r)), ZOOM.max]);
  }

  /** Draw in `next` (`first`: the first data's world, which is framed whole): its bands, its zoom-out limit, and the
   * camera on the same part of the map. A drag under way ends where it is, unsaved: its systems' places and the
   * pointer were measured in the world before, so its systems go where the new data has them. */
  private setWorld(next: World, { first }: { first: boolean }): void {
    const prev = this.world;
    if (sameWorld(prev, next)) return;
    this.world = next;
    this.drag = null;
    drawBands(this.layers.bands, this.opts.bandTitles, next);
    const r = this.root.getBoundingClientRect();
    if (!r.width || !r.height) return;
    this.applyZoomLimits(r);
    if (!this.fittedOnce) return;
    if (first) {
      this.fit(null, false);
      return;
    }
    const t = keepView(this.transform, { from: prev, to: next }, r);
    this.camera.moveTo(this.transform, zoomIdentity.translate(t.x, t.y).scale(t.k), false);
  }

  /** Show these nodes (kept nodes update in place) in their world (the smallest without one), stored edges and
   * subnets. */
  setData(data: { nodes: MapNode[]; world?: MapWorld; edges?: MapEdge[]; subnets?: Subnet[] }): void {
    const first = !this.hasData;
    this.hasData = true;
    this.setWorld(mapWorld(data.world), { first });
    const keep = new Set(data.nodes.map((n) => n.id));
    for (const [id, ne] of this.nodes) {
      if (!keep.has(id)) {
        ne.g.remove();
        this.nodes.delete(id);
      }
    }
    for (const n of data.nodes) {
      const existing = this.nodes.get(n.id);
      if (existing) existing.node = n;
      else this.nodes.set(n.id, this.createNode(n));
    }
    if (this.drag?.offset) this.placeGroup(this.drag.move, this.drag.offset);
    this.edges = data.edges ?? [];
    this.subnets = data.subnets ?? [];
    this.drawLayout();
    this.applyStates();
  }

  /** Computed lines: TTP reports (source -> target, coloured by actor, drafts dashed), COP
   * actor TTPs, and the hunters' events layer. */
  setLines(lines: MapLine[], opts: LineOptions = {}): void {
    this.scene.setLines(lines, opts);
  }

  /** Draw each of these subnets as one summary node (its tiles in every column), and every other subnet in full. A
   * line to a system inside a collapsed subnet ends at its summary. */
  setCollapsed(subnetIds: Iterable<string>): void {
    const next = new Set(subnetIds);
    if (next.size === this.collapsed.size && [...next].every((id) => this.collapsed.has(id))) return;
    this.collapsed = next;
    if (!this.hasData) return;
    this.drawLayout();
    for (const ne of this.nodes.values()) ne.g.classList.toggle(MARK_CLASS.hidden, this.scene.isHidden(ne.node.id));
  }

  /** Nodes picked for a multi-select action (merge); dragging one of them moves them all. */
  setSelected(ids: Iterable<string>): void {
    const next = new Set(ids);
    this.remark(this.selected, next, MARK_CLASS.selected);
    this.selected = next;
    this.view.refresh();
  }

  /** The node with this id, as last given or dragged. */
  nodeData(id: string | null): MapNode | undefined {
    return id ? this.nodes.get(id)?.node : undefined;
  }

  /** Where the system with this id is (world units), if it is on the map. */
  private at(id: string): Point | undefined {
    const n = this.nodes.get(id)?.node;
    return n ? this.pos(n) : undefined;
  }

  /** Each system's group and where it is, for the view to draw or not; a selected one is always drawn, since a drag of
   * the selection moves it, and so is one a drag is moving (a tile's can reach well off screen). */
  private *viewSystems(): Generator<ViewSystem> {
    const dragged = this.drag?.move.starts;
    for (const { g, node } of this.nodes.values())
      yield { g, at: this.pos(node), keep: this.selected.has(node.id) || dragged?.has(node.id) === true };
  }

  private createNode(n: MapNode): NodeEl {
    const ne = createNodeElements(this.layers.nodes, n, !!this.opts.onNodeClick);
    const { onNodeClick, onNodeContext } = this.opts;
    bindNodeEvents(ne.g, {
      onActivate: (e) => onNodeClick?.(ne.node, e),
      onContext: onNodeContext ? (e) => onNodeContext(ne.node, e) : undefined,
      onEnter: this.tip ? () => this.showTip(ne) : undefined,
      onLeave: this.tip ? () => this.tip?.hide() : undefined,
    });
    if (this.opts.draggable) this.bindDrag(ne.g, () => ({ ids: this.dragged(ne.node.id), from: this.pos(ne.node) }));
    return ne;
  }

  private stateOf(n: MapNode): NodeState {
    return this.states[n.id] || n.state || "untouched";
  }

  private updateNode(ne: NodeEl): void {
    const n = ne.node;
    const device = deviceOf(n);
    const state = this.stateOf(n);
    placeNode(ne.g, this.pos(n));
    const marks = {
      highlighted: this.highlighted.has(n.id),
      selected: this.selected.has(n.id),
      hidden: this.scene.isHidden(n.id),
    };
    ne.g.setAttribute("class", nodeClass(n, device, state, marks));
    drawNodeBody(ne, device);
    ne.label.textContent = shortLabel(n.label);
    ne.g.setAttribute("aria-label", nodeAriaLabel(n, device, state));
    heatHalo(ne.halo, recencyHeat(n.last_event_at, Date.now()));
    drawCountBadge(ne);
  }

  // ---- arranging ----------------------------------------------------------------------

  /** The systems a drag of system `id` moves: every selected system that shows, when it is selected; else itself. */
  private dragged(id: string): string[] {
    if (!this.selected.has(id)) return [id];
    return [...this.selected].filter((s) => this.nodes.has(s) && !this.scene.isHidden(s));
  }

  /** Drag `group(press)`'s systems together by `target`; the offset is measured from its `from`. */
  private bindDrag(target: SVGElement, group: (press: Point) => { ids: readonly string[]; from: Point }): void {
    attachDrag(target, this.layers.nodes, {
      onStart: (x, y) => {
        const { ids, from } = group([x, y]);
        const nodes = ids.map((id) => this.nodeData(id)).filter((n): n is MapNode => n !== undefined);
        this.drag = { move: startMove(nodes, from, this.world), offset: null };
        target.classList.add("dragging");
        this.tip?.hide();
        this.view.refresh();
      },
      onMove: (x, y) => {
        if (!this.drag) return;
        this.drag.offset = moveBy(this.drag.move, [x, y]);
        this.moveGroup(this.drag.move, this.drag.offset);
      },
      onEnd: (moved) => {
        target.classList.remove("dragging");
        if (moved && this.drag) this.opts.onNodeDragEnd?.(this.positionsOf(this.drag.move.ids));
        this.drag = null;
        this.view.refresh();
      },
    });
  }

  /** Move a group's systems by `offset`, and redraw only what follows them (measured: canvasRedraw.ts). */
  private moveGroup(move: GroupMove, offset: Point): void {
    this.placeGroup(move, offset);
    this.scene.moved(new Set(move.ids));
  }

  /** Put a group's systems `offset` from where they started, without redrawing what follows them. */
  private placeGroup(move: GroupMove, offset: Point): void {
    for (const p of movedShares(move, offset, this.world)) {
      const ne = this.nodes.get(p.node_id);
      if (!ne) continue;
      ne.node = { ...ne.node, x: p.x, y: p.y };
      placeNode(ne.g, this.pos(ne.node));
    }
  }

  /** A tile's handles and summary drag its systems; its parts open its menu or collapse and expand it. */
  private bindTile(target: SVGElement, tile: TileModel, part: TilePart): void {
    if (part !== "toggle") this.bindDrag(target, (press) => ({ ids: tile.memberIds, from: press }));
    const { onTileMenu, onTileToggle } = this.opts;
    const ref = tileRef(tile);
    bindTileEvents(target, {
      onActivate: part === "handle" || !onTileToggle ? undefined : () => onTileToggle(ref),
      onMenu: onTileMenu ? (at) => onTileMenu(ref, at) : undefined,
    });
  }

  /** Everything drawn from node positions: subnet tiles and summaries, host frames, edges and lines. */
  private drawLayout(): void {
    this.scene.draw({
      nodes: [...this.nodes.values()].map((ne) => ne.node),
      subnets: this.subnets,
      edges: this.edges,
      world: this.world,
      collapsed: this.collapsed,
    });
    this.scene.markMatches(this.highlighted);
  }

  // ---- states, highlights, trails, animation -------------------------------------------

  /** Node states (touched, compromised, contained) that override the nodes' own. */
  setStates(states: Record<string, NodeState>): void {
    this.states = { ...states };
    this.applyStates();
  }

  /** Draw every system again (its class written whole), then decide again which are drawn. */
  private applyStates(): void {
    for (const ne of this.nodes.values()) this.updateNode(ne);
    this.view.refresh();
  }

  /** Move a mark's class from the nodes in `before` to those in `after`, touching only the nodes that change. */
  private remark(before: ReadonlySet<string>, after: ReadonlySet<string>, cls: string): void {
    for (const id of before) if (!after.has(id)) this.nodes.get(id)?.g.classList.remove(cls);
    for (const id of after) if (!before.has(id)) this.nodes.get(id)?.g.classList.add(cls);
  }

  /** Highlight these nodes and fade the rest (none: nothing fades), in one pass over the nodes that change: a class
   * on the map, and one on each match. A summary counts the matches inside its subnet. */
  highlight(ids: Iterable<string>): void {
    const next = new Set(ids);
    this.remark(this.highlighted, next, MARK_CLASS.highlighted);
    this.highlighted = next;
    this.root.classList.toggle("nm-has-hl", next.size > 0);
    this.scene.markMatches(next);
  }

  /** Show or hide the live edges (connections and links). */
  showLiveEdges(show: boolean): void {
    this.layers.edges.style.display = show ? "" : "none";
  }

  /** Remove every play-mode trail, marker and ripple. */
  clearTrails(): void {
    this.play.clear();
  }

  /** A trail from one node to another (`current`: the step being shown, drawn hot). */
  addTrail(from: string, to: string, style: string, current = false): void {
    this.play.trail(from, to, style, current);
  }

  /** Animate a marker travelling along the edge over `ms`; resolves when it lands. */
  animateEdge(from: string, to: string, style: string, ms: number): Promise<void> {
    return this.play.travel(from, to, style, ms);
  }

  /** A ring spreading from a node. */
  ripple(id: string, style: string): void {
    this.play.ripple(id, style);
  }

  /** Rings spreading from a node, `repeat` times, one after another. */
  pulse(id: string, style: string, repeat = 2): void {
    this.play.pulse(id, style, repeat);
  }

  // ---- camera -------------------------------------------------------------------------

  /** Frame these nodes (all of the map's world for none), keeping `padding` world units around them. */
  fit(ids: string[] | null, animate = true, padding = ZOOM.fitPadding): void {
    const r = this.root.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const nodes = (ids ?? []).map((id) => this.nodes.get(id)?.node).filter((n) => n !== undefined);
    const t = fitTransform(fitBounds(nodes, padding, this.world), this.screen(r));
    this.camera.moveTo(this.transform, zoomIdentity.translate(t.x, t.y).scale(t.k), animate && !this.reduceMotion);
  }

  /** Zoom in (`factor` above 1) or out about the middle of the map, or about `at` (pixels from its top left): to
   * `factor` times the zoom a move in progress is heading for, keeping the point under `at` where it is now. */
  zoomBy(factor: number, at?: Point): void {
    const r = this.root.getBoundingClientRect();
    const f = (factor * (this.camera.heading ?? this.transform).k) / this.transform.k;
    const t = zoomAbout(this.transform, f, at ?? centreOf(r), minScale(this.world, this.screen(r)));
    this.camera.moveTo(this.transform, zoomIdentity.translate(t.x, t.y).scale(t.k), !this.reduceMotion);
  }

  // ---- tooltip ------------------------------------------------------------------------

  private showTip(ne: NodeEl): void {
    const n = ne.node;
    const host = n.runs_on_id ? this.nodes.get(n.runs_on_id)?.node.label : undefined;
    const at = this.transform.apply(this.pos(n));
    this.tip?.show(n, { state: this.stateOf(n), host, at, mapWidth: this.root.getBoundingClientRect().width });
  }

  /** Where these systems are now, as shares of the world. */
  private positionsOf(ids: readonly string[]): NodePosition[] {
    return ids.flatMap((id) => {
      const n = this.nodes.get(id)?.node;
      return n ? [{ node_id: id, x: n.x, y: n.y }] : [];
    });
  }

  /** Normalized positions for every node (after drags). */
  positions(): NodePosition[] {
    return this.positionsOf([...this.nodes.keys()]);
  }
}
