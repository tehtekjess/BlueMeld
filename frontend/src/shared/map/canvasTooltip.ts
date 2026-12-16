// The node tooltip: its HTML (every value escaped) and where it sits.

import { fmtUtc, plural } from "../format";
import type { Labels, MapNode, NodeState } from "../types";
import { numberOr, TOOLTIP, type Point } from "./canvasModel";
import { deviceOf, iconSvg, type DeviceType } from "./devices";

/** The tooltip element, hidden until a node is hovered. */
export function createTip(root: HTMLDivElement): HTMLDivElement {
  const tip = document.createElement("div");
  tip.className = "nm-tip";
  root.appendChild(tip);
  return tip;
}

/** The size of the map the tooltip stays inside, in pixels. */
export interface MapSize {
  width: number;
  height: number;
}

/** Place the tooltip beside a node at screen point `at`, inside the map, and show it. One taller than the map
 * starts at its top. */
export function placeTip(tip: HTMLDivElement, map: MapSize, at: Point): void {
  const lowest = map.height - tip.offsetHeight - TOOLTIP.minTop;
  tip.style.left = `${Math.min(map.width - TOOLTIP.width, at[0] + TOOLTIP.dx)}px`;
  tip.style.top = `${Math.max(TOOLTIP.minTop, Math.min(lowest, at[1] + TOOLTIP.dy))}px`;
  tip.classList.add("show");
}

const HTML_ESCAPES: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };

function escapeHtml(s: string): string {
  return s.replace(/[&<>"]/g, (c) => HTML_ESCAPES[c] ?? c);
}

/** The words the tooltip counts a system's boards in: the organization's labels, in lower case. */
export interface InvestigationNouns {
  one: string;
  many: string;
}

/** The words without the organization's labels. */
export const DEFAULT_INVESTIGATION_NOUNS: InvestigationNouns = Object.freeze({
  one: "investigation",
  many: "investigations",
});

/** The organization's words for an investigation and for investigations, in lower case. */
export function investigationNouns(labels: Pick<Labels, "investigation" | "investigations">): InvestigationNouns {
  return {
    one: (labels.investigation || DEFAULT_INVESTIGATION_NOUNS.one).toLowerCase(),
    many: (labels.investigations || DEFAULT_INVESTIGATION_NOUNS.many).toLowerCase(),
  };
}

/** What the tooltip says besides the node's own fields. */
export interface TipContext {
  /** The label of the system the node runs on. */
  host?: string;
  /** The words to count its boards in; "investigation(s)" by default. */
  nouns?: InvestigationNouns;
}

/** The tooltip's HTML for a node. Every value is escaped, the organization's words too. */
export function tooltipHtml(
  n: MapNode,
  state: NodeState,
  device: DeviceType,
  { host: hostLabel, nouns = DEFAULT_INVESTIGATION_NOUNS }: TipContext = {},
): string {
  const ids = Array.isArray(n.identifiers) ? n.identifiers : [];
  return [
    `<div class="nm-tip-title">${escapeHtml(n.label)}</div>`,
    `<div class="nm-tip-device band-${n.band}">${iconSvg(device.icon, TOOLTIP.iconPx)}${escapeHtml(device.label)}</div>`,
    n.ip && n.ip !== n.label ? `<div class="mono">${escapeHtml(n.ip)}</div>` : "",
    n.role ? `<div>${escapeHtml(n.role)}</div>` : "",
    ids.length ? `<div class="mono nm-tip-ids">${identifierList(ids)}</div>` : "",
    hostLabel !== undefined ? `<div class="nm-tip-meta">runs on ${escapeHtml(hostLabel)}</div>` : "",
    `<div class="nm-tip-meta"><span class="dot band-${n.band}"></span>${n.band} space${n.band_locked ? " (set by hand)" : ""} · ${state}${containedSince(n, state)}</div>`,
    activeAgainLine(n, state),
    investigationsLine(n, nouns),
  ].join("");
}

function identifierList(ids: readonly (string | { value: string })[]): string {
  return ids
    .slice(0, TOOLTIP.maxIdentifiers)
    .map((i) => escapeHtml(typeof i === "string" ? i : i.value))
    .join(" · ");
}

/** " since 2026-09-21 16:31Z", after a contained system's state; nothing for any other. */
function containedSince(n: MapNode, state: NodeState): string {
  return state === "contained" && n.contained_at ? ` since ${fmtUtc(n.contained_at, "minute")}` : "";
}

/** When a system compromised again had been contained, and when something was seen on it after. */
function activeAgainLine(n: MapNode, state: NodeState): string {
  if (state !== "compromised" || !n.contained_at || !n.active_again_at) return "";
  const [since, again] = [n.contained_at, n.active_again_at].map((t) => fmtUtc(t, "minute"));
  return `<div class="nm-tip-meta">contained ${since}, active again ${again}</div>`;
}

/** "2 investigations · 5 events", in the singular for one; nothing for a system in no investigation. */
function investigationsLine(n: MapNode, nouns: InvestigationNouns): string {
  if (!n.investigations) return "";
  const boards = plural(n.investigations, nouns.one, nouns.many);
  return `<div class="nm-tip-meta">${escapeHtml(boards)} · ${plural(numberOr(n.events, 0), "event")}</div>`;
}

/** The map's tooltip: a system's details beside it while it is hovered. */
export class MapTip {
  private readonly el: HTMLDivElement;

  /** `nouns`: the words to count a system's boards in ("investigation(s)" by default). */
  constructor(
    root: HTMLDivElement,
    private readonly nouns?: InvestigationNouns,
  ) {
    this.el = createTip(root);
  }

  /** Show `n`'s details (`host`: the name of the system it runs on) beside screen point `at`, inside the
   * map. */
  show(n: MapNode, { state, host, at, map }: { state: NodeState; host?: string; at: Point; map: MapSize }): void {
    this.el.innerHTML = tooltipHtml(n, state, deviceOf(n), { host, nouns: this.nouns });
    placeTip(this.el, map, at);
  }

  hide(): void {
    this.el.classList.remove("show");
  }
}
