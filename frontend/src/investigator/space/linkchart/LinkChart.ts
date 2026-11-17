// The link chart canvas: boards, the observables that connect them, labelled lines, suggested
// links, campaign outlines, collapsed groups, the shelf of boards that connect to nothing, and
// question badges, laid out by d3-force; zoomed out, the overview names each group. People can pin
// a node by dragging it (double-click releases it). Framework-free; LinkChartView owns the data
// and the side panel. This class composes the parts: the layout (layout.ts), drawing (draw*.ts,
// positions.ts, highlight.ts, overview.ts) and interaction (interaction.ts, camera.ts).

import { select } from "d3-selection";
import { ChartCamera } from "./camera";
import type { ChartSelection, LabelBox, Layer, Layers, LinkChartCallbacks, Pins, SvgRoot } from "./chartTypes";
import { collectBadges, renderBadges } from "./drawBadges";
import { renderEdgeLabels, renderEdges } from "./drawEdges";
import { groupColor, renderGroupLabels, renderHulls } from "./drawGroups";
import { renderNodes } from "./drawNodes";
import { renderShelf } from "./drawShelf";
import { CAMERA, coord } from "./geometry";
import { applyHighlight } from "./highlight";
import { ChartInteraction } from "./interaction";
import { ChartLayout } from "./layout";
import type { ChartView } from "./model";
import { prefersReducedMotion } from "./motion";
import { OverviewLabels } from "./overview";
import { positionAll } from "./positions";

const SVGNS = "http://www.w3.org/2000/svg";

/** The link chart drawn into a host element. Call `destroy` when the host goes away. */
export class LinkChart {
  readonly svg: SVGSVGElement;
  private readonly root: SvgRoot;
  private readonly layers: Layers;
  private readonly camera: ChartCamera;
  private readonly layout: ChartLayout;
  private readonly interaction: ChartInteraction;
  private readonly overview: OverviewLabels;
  private readonly resize: ResizeObserver;
  private view: ChartView | null = null;
  private readonly colors = new Map<string, string>();
  private readonly labelBoxes = new Map<string, LabelBox>();
  private selected: ChartSelection | null = null;
  private matchSet: Set<string> | null = null;
  private inside: ReadonlyMap<string, number> = new Map();
  private readOnly = false; // "as of" mode: nothing a person does here is saved
  private settleNextView = false;

  constructor(host: HTMLElement, cb: LinkChartCallbacks) {
    this.svg = document.createElementNS(SVGNS, "svg");
    this.svg.setAttribute("class", "lc-svg");
    // a group, not an image: an image's content is hidden from screen readers, and the nodes are buttons
    this.svg.setAttribute("role", "group");
    this.setNoun("investigations");
    host.appendChild(this.svg);
    this.root = select(this.svg);
    const viewport: Layer = this.root.append("g");
    const layer = (name: keyof Layers): Layer => viewport.append("g").attr("class", `lc-${name}`);
    // Appended in this order, so later layers draw on top.
    this.layers = {
      hulls: layer("hulls"),
      edges: layer("edges"),
      elabels: layer("elabels"),
      nodes: layer("nodes"),
      badges: layer("badges"),
      glabels: layer("glabels"),
    };
    // after the viewport, so the overview's labels draw on top at screen size
    this.overview = new OverviewLabels(this.root, (sel, focus) => cb.onGoTo(sel, focus));
    this.camera = new ChartCamera(this.root, viewport, host, () => {
      this.placeOverview();
    });
    this.layout = new ChartLayout(() => {
      this.ticked();
    });
    this.interaction = new ChartInteraction({
      callbacks: cb,
      layout: this.layout,
      isReadOnly: () => this.readOnly,
      redraw: () => {
        this.ticked();
      },
      zoomAt: (factor, at) => {
        this.camera.zoomAt(factor, at);
      },
    });
    this.interaction.bindBackground(this.root, this.svg);
    this.resize = new ResizeObserver(() => {
      if (!this.camera.fitted && this.view) this.fit(false);
    });
    this.resize.observe(host);
  }

  destroy(): void {
    this.layout.stop();
    this.resize.disconnect();
    this.svg.remove();
  }

  /**
   * Draws a new view. `pins` fix nodes where people put them; `animate` lets the layout move from
   * the previous view (the first view, and the one after `settleNext`, settle at once). The chart
   * fits itself into view once.
   */
  setView(view: ChartView, pins: Pins, animate: boolean): void {
    this.view = view;
    this.layout.sync(view, pins);
    view.groups.forEach((g, i) => this.colors.set(g.id, groupColor(g, i)));
    this.render(view);
    const settle = this.settleNextView;
    this.settleNextView = false;
    this.layout.run(view, animate && !settle && !prefersReducedMotion, () => {
      this.ticked();
    });
    if (!this.camera.fitted) this.fit(false);
  }

  /** Settles the next view at once instead of animating it, so the camera can go to where its nodes end up. */
  settleNext(): void {
    this.settleNextView = true;
  }

  setSelected(sel: ChartSelection | null): void {
    this.selected = sel;
    this.applyClasses();
  }

  /** Names the chart for screen readers in the organization's word for investigations (plural, lower case). */
  setNoun(investigations: string): void {
    this.svg.setAttribute("aria-label", `Link chart: ${investigations} and the observables that connect them`);
  }

  /** Read-only ("as of" a past date): double-click no longer releases a pin. */
  setReadOnly(on: boolean): void {
    this.readOnly = on;
  }

  /** Dims what doesn't match the search (null shows everything); a collapsed group says how many it holds (`inside`). */
  setMatches(m: Set<string> | null, inside: ReadonlyMap<string, number> = new Map()): void {
    this.matchSet = m;
    this.inside = inside;
    this.applyClasses();
  }

  /** Fits every node into view. */
  fit(animate: boolean): void {
    this.camera.fit([...this.layout.nodes.values()], animate);
  }

  /** Zooms by `factor` (above 1 zooms in). */
  zoomBy(factor: number): void {
    this.camera.zoomBy(factor);
  }

  /**
   * Takes the camera to a node or a collapsed group's card, centred at a scale its text can be read
   * at; or frames an expanded group's members. With `focus`, the keyboard focus follows once the
   * camera is still. Returns false when it isn't drawn.
   */
  centerOn(id: string, focus = false): boolean {
    const g = this.view?.groups.find((x) => x.id === id && !x.collapsed);
    const members = (g ? g.members : []).map((m) => this.layout.nodes.get(m)).filter((n) => n !== undefined);
    const n = this.layout.nodes.get(id);
    if (members.length) this.camera.fit(members, true, false);
    else if (n) this.camera.centerOn({ x: coord(n.x), y: coord(n.y) }, CAMERA.revealScale);
    else return false;
    if (focus) this.camera.whenStill(() => this.focusOn(id));
    return true;
  }

  /** Focuses what the chart draws for `id`: its node, or its group's label (the overview's label
   * while zoomed out that far). */
  private focusOn(id: string): void {
    const label = this.svg.classList.contains("overview") ? "g.lc-olabel" : "g.lc-glabel";
    const drawn = [...this.svg.querySelectorAll<SVGGElement>(`g.lc-node, ${label}`)];
    const el = drawn.find(
      (e) => (select<SVGGElement, { id?: string }>(e).datum() as { id?: string } | undefined)?.id === id,
    );
    el?.focus({ preventScroll: true });
  }

  private render(view: ChartView): void {
    const nodesEntered = renderNodes(this.layers.nodes, view, {
      nodes: this.layout.nodes,
      colors: this.colors,
      readOnly: this.readOnly,
    });
    this.interaction.bindNodes(nodesEntered);
    this.interaction.bindEdges(renderEdges(this.layers.edges, view));
    renderEdgeLabels(this.layers.elabels, view);
    const expanded = view.groups.filter((g) => !g.collapsed);
    renderHulls(this.layers.hulls, expanded, this.colors);
    this.labelBoxes.clear();
    this.interaction.bindGroupLabels(renderGroupLabels(this.layers.glabels, expanded, this.colors, this.labelBoxes));
    this.interaction.bindBadges(renderBadges(this.layers.badges, collectBadges(view, expanded)));
    renderShelf(this.layers.hulls, this.layout.shelf);
    this.overview.render(view, this.colors, this.layout.shelf);
    this.applyClasses();
  }

  private ticked(): void {
    positionAll({ layers: this.layers, nodes: this.layout.nodes, labelBoxes: this.labelBoxes });
    this.placeOverview();
  }

  private placeOverview(): void {
    this.overview.place(this.camera.transform, this.layout.nodes, this.layout.shelf);
  }

  private applyClasses(): void {
    if (!this.view) return;
    applyHighlight(this.layers, this.view, { selected: this.selected, matches: this.matchSet, inside: this.inside });
    this.overview.highlight(this.selected, this.matchSet);
  }
}
