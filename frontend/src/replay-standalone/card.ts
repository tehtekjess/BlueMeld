// The standalone replay's description card and clock, redrawn on every step, and the device key.
import { devicesIn, iconSvg } from "../shared/map/devices";
import { elapsed, fmtUtc, plural } from "../shared/format";
import type { MapNode, Step } from "../shared/types";
import { h } from "./dom";

const KEY_ICON_PX = 14;

/** The key to the device icons drawn on the map (the app's markup and styles), or null when the
 * map has no systems. */
export function deviceKey(nodes: MapNode[]): HTMLDivElement | null {
  const devices = devicesIn(nodes);
  if (!devices.length) return null;
  const key = h("div", { class: "dev-strip sr-devices", "aria-label": "Device key" });
  key.append(h("span", { class: "dev-strip-title" }, "Devices"));
  for (const d of devices) {
    const item = h("span", { class: "dev-strip-item" });
    item.innerHTML = iconSvg(d.icon, KEY_ICON_PX); // constant icon geometry, not keyframe data
    item.append(" ", d.label);
    key.append(item);
  }
  return key;
}

/** "Step 3 of 12", the step's time and the time since the first step. Times read exactly as in
 * the in-app player (shared/format.ts is framework-free). */
export function clockText(index: number, total: number, step: Step | null): string {
  const time = step ? fmtUtc(step.t, step.card.precision) : "";
  const since = step ? elapsed(step.elapsed_s) : "";
  return `Step ${index} of ${total}  ${time}  ${since}`;
}

/** Redraw the card for the step shown (or how to start), with the device key at its foot. */
export function renderCard(card: HTMLElement, step: Step | null, total: number, key: HTMLElement | null): void {
  card.replaceChildren();
  card.append(...(step ? stepParts(step) : readyParts(total)));
  if (key) card.append(key);
}

function readyParts(total: number): HTMLElement[] {
  return [
    h("div", { class: "sr-kind" }, "Ready"),
    h("div", { class: "sr-title" }, plural(total, "step")),
    h("p", { class: "sr-text" }, "Press play (space) to watch what happened, in order."),
  ];
}

function stepParts(step: Step): HTMLElement[] {
  const c = step.card;
  const parts: HTMLElement[] = [
    h("div", { class: "sr-kind" }, c.kind + (c.event_count > 1 ? ` · ${c.event_count} events` : "")),
    h("div", { class: "sr-title" }, c.title),
  ];
  if (c.management_text) parts.push(h("p", { class: "sr-text" }, c.management_text));
  parts.push(metaList(step));
  if (c.evidence_thumbs.length) {
    const captions = c.evidence_thumbs.map((t) => t.caption).join("; ");
    parts.push(h("div", { class: "sr-kind" }, "Evidence: " + captions));
  }
  return parts;
}

function metaList(step: Step): HTMLDListElement {
  const c = step.card;
  const dl = h("dl", { class: "sr-meta" });
  const row = (term: string, value: string) => dl.append(h("dt", {}, term), h("dd", {}, value));
  if (c.technique) row("Technique", `${c.technique.id} ${c.technique.gloss}`);
  if (c.ttp) row("Report", `${c.ttp.key}${c.ttp.version ? ` v${c.ttp.version}` : ""}`);
  if (c.threat_actor) row("Actor", c.threat_actor);
  if (c.actor && c.actor !== c.threat_actor) row("Who", c.actor);
  row("When", fmtUtc(step.t, c.precision));
  return dl;
}
