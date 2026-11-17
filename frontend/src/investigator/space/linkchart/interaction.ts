// What people do on the link chart: select with a click or the keyboard, expand a collapsed group
// or release a pin with a double-click, drag a node to pin it, open a badge's questions, and step
// the zoom with a double-click on the background (in at the pointer; out with Shift). The chart
// saves nothing itself; it reports through LinkChartCallbacks.

import { drag, type D3DragEvent, type DragBehavior, type SubjectPosition } from "d3-drag";
import { bindClickSteps } from "@shared/map/clickSteps";
import type { Badge, Joined, LinkChartCallbacks, SimNode, SvgRoot } from "./chartTypes";
import { DRAG_CLICK_DISTANCE, ZOOM } from "./geometry";
import { isPinned, pinnedAt, type ChartLayout } from "./layout";
import type { VEdge, VGroup, VNode } from "./model";
import { prefersReducedMotion } from "./motion";

type NodeDragEvent = D3DragEvent<SVGGElement, VNode, VNode | SubjectPosition>;

/** Where the pointer is on the screen (client pixels). */
interface ScreenPoint {
  x: number;
  y: number;
}

/** Where on the screen the pointer driving a drag event is: the mouse, or the touch that drags. */
function screenPoint(ev: NodeDragEvent): ScreenPoint | null {
  const source: unknown = ev.sourceEvent;
  if (source instanceof MouseEvent) return { x: source.clientX, y: source.clientY };
  if (typeof TouchEvent === "function" && source instanceof TouchEvent) {
    const touch = [...source.changedTouches].find((t) => t.identifier === ev.identifier);
    if (touch) return { x: touch.clientX, y: touch.clientY };
  }
  return null;
}

/** Whether the pointer has gone further than a click's jitter (d3's own test for `clickDistance`). */
function movedPast(from: ScreenPoint | null, to: ScreenPoint | null): boolean {
  if (!from || !to) return true;
  return Math.hypot(to.x - from.x, to.y - from.y) > DRAG_CLICK_DISTANCE;
}

/** What the interactions need from the chart. */
export interface InteractionDeps {
  callbacks: LinkChartCallbacks;
  layout: ChartLayout;
  /** "As of" a past date: a double-click doesn't release a pin. */
  isReadOnly: () => boolean;
  /** Redraws positions at once (with reduced motion, a drag moves the node without the simulation). */
  redraw: () => void;
  /** Zooms by `factor` keeping the point `at` (pixels from the chart's top left) still. */
  zoomAt: (factor: number, at: readonly [number, number]) => void;
}

/** What a double-click on the chart may land on and still zoom: everything but what does something
 * itself (nodes, labels, badges, the overview's labels and suggested links). A group's outline, the
 * shelf and a plain line are background. */
const OWN_DOUBLE_CLICK = "g.lc-node, g.lc-glabel, g.lc-qb, g.lc-olabel, line.sugg";

/** Whether a double-click on `target` is on the chart's background. */
export function onBackground(target: EventTarget | null): boolean {
  return target instanceof Element && !target.closest(OWN_DOUBLE_CLICK);
}

/** Makes `sel` act on a click or on Enter. */
function onActivate<D>(sel: Joined<SVGGElement, D>, act: (d: D) => void): void {
  sel
    .on("click", (ev: MouseEvent, d) => {
      ev.stopPropagation();
      act(d);
    })
    .on("keydown", (ev: KeyboardEvent, d) => {
      if (ev.key === "Enter") act(d);
    });
}

/** Wires the chart's elements to the callbacks; holds the state of a drag in progress. */
export class ChartInteraction {
  private dragging: { id: string; moved: boolean; from: ScreenPoint | null } | null = null;

  constructor(private readonly deps: InteractionDeps) {}

  /** A click on the background (a group's outline, the shelf and a plain line count) clears the
   * selection; a double-click on it zooms a step in at the pointer, or out with Shift, and so does
   * every further click in quick succession (clickSteps.ts), so clicking away keeps zooming. */
  bindBackground(root: SvgRoot, svg: SVGSVGElement): void {
    root.on("click", (ev: MouseEvent) => {
      if (onBackground(ev.target)) this.deps.callbacks.onSelect(null);
    });
    bindClickSteps(svg, { isBackground: onBackground, enabled: () => true, step: ZOOM.step, zoomAt: this.deps.zoomAt });
  }

  /** Nodes: click, Enter or Space select; double-click expands or releases a pin; drag pins. */
  bindNodes(enter: Joined<SVGGElement, VNode>): void {
    const select = (d: VNode): void => {
      this.deps.callbacks.onSelect({ kind: d.kind, id: d.id });
    };
    enter
      .on("click", (ev: MouseEvent, d) => {
        ev.stopPropagation();
        select(d);
      })
      .on("keydown", (ev: KeyboardEvent, d) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          select(d);
        }
      })
      .on("dblclick", (ev: MouseEvent, d) => {
        ev.stopPropagation();
        this.doubleClicked(d);
      })
      .call(this.dragBehaviour());
  }

  /** Suggested links select the suggestion when clicked; other lines let the click through. */
  bindEdges(lines: Joined<SVGLineElement, VEdge>): void {
    lines.on("click", (ev: MouseEvent, d) => {
      if (d.suggestion) {
        ev.stopPropagation();
        this.deps.callbacks.onSelect({ kind: "suggestion", id: d.suggestion.id });
      }
    });
  }

  /** A group's label selects the group. */
  bindGroupLabels(enter: Joined<SVGGElement, VGroup>): void {
    onActivate(enter, (d) => {
      this.deps.callbacks.onSelect({ kind: "group", id: d.id });
    });
  }

  /** A badge opens the questions about its node or campaign. */
  bindBadges(enter: Joined<SVGGElement, Badge>): void {
    onActivate(enter, (d) => {
      this.deps.callbacks.onQuestions(d.key);
    });
  }

  private doubleClicked(d: VNode): void {
    const { callbacks, layout } = this.deps;
    if (d.kind === "group") {
      callbacks.onExpand(d.id);
      return;
    }
    const n = layout.nodes.get(d.id);
    if (n && isPinned(n) && !this.deps.isReadOnly()) {
      layout.unpin(n);
      callbacks.onUnpin(d.id);
      layout.reheat();
    }
  }

  private dragBehaviour(): DragBehavior<SVGGElement, VNode, VNode | SubjectPosition> {
    return drag<SVGGElement, VNode>()
      .clickDistance(DRAG_CLICK_DISTANCE)
      .on("start", (ev: NodeDragEvent, d) => {
        this.dragging = { id: d.id, moved: false, from: screenPoint(ev) };
      })
      .on("drag", (ev: NodeDragEvent, d) => {
        const n = this.deps.layout.nodes.get(d.id);
        if (n) this.dragged(ev, n);
      })
      .on("end", (ev: NodeDragEvent, d) => {
        this.dropped(ev, d);
      });
  }

  private dragged(ev: NodeDragEvent, n: SimNode): void {
    if (this.dragging && !this.dragging.moved) {
      // d3 sends a drag event for every mousemove: a click with a pixel or two of jitter is still a click
      if (!movedPast(this.dragging.from, screenPoint(ev))) return;
      this.dragging.moved = true;
      if (!ev.active && !prefersReducedMotion) this.deps.layout.keepWarm();
    }
    n.fx = ev.x;
    n.fy = ev.y;
    if (prefersReducedMotion) {
      n.x = ev.x;
      n.y = ev.y;
      this.deps.redraw();
    }
  }

  private dropped(ev: NodeDragEvent, d: VNode): void {
    const gesture = this.dragging;
    this.dragging = null;
    if (!gesture?.moved) return; // a click, not a drag
    if (!ev.active) this.deps.layout.letCool();
    const n = this.deps.layout.nodes.get(d.id);
    const at = n ? pinnedAt(n) : null;
    if (at) this.deps.callbacks.onPin(d.id, Math.round(at.x), Math.round(at.y));
  }
}
