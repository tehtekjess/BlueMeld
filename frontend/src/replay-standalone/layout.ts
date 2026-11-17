// The standalone replay's page: the title bar with the TLP stamp, the map and the description
// card, the transport bar, and the footer.
import type { Keyframes } from "../shared/types";
import { h } from "./dom";

/** The elements the player updates and listens to. */
export interface PlayerUi {
  mapHost: HTMLDivElement;
  card: HTMLElement;
  clock: HTMLDivElement;
  slider: HTMLInputElement;
  speed: HTMLSelectElement;
  buttons: {
    home: HTMLButtonElement;
    back: HTMLButtonElement;
    play: HTMLButtonElement;
    fwd: HTMLButtonElement;
    end: HTMLButtonElement;
    loop: HTMLButtonElement;
    each: HTMLButtonElement;
    firstContact: HTMLButtonElement;
    full: HTMLButtonElement;
  };
}

const SPEEDS = ["slow", "normal", "fast"] as const;

/** Build the page inside `root`. `root`'s data attributes carry the title, version and organization. */
export function buildPlayer(root: HTMLElement, kf: Keyframes, tlp: string): PlayerUi {
  const mapHost = h("div", { class: "sr-map" });
  const card = h("aside", { class: "sr-card", "aria-live": "polite" });
  const main = h("div", { class: "sr-main" });
  main.append(mapHost, card);
  const { bar, ...controls } = buildBar(kf);
  root.append(buildTop(root, tlp), main, bar, buildFoot(root, kf, tlp));
  return { mapHost, card, ...controls };
}

function buildTop(root: HTMLElement, tlp: string): HTMLDivElement {
  const top = h("div", { class: "sr-top" });
  const logo = h("b", {}, "BlueMeld replay");
  const title = h("h1", {}, `${root.dataset.title || ""} · v${root.dataset.version || ""}`);
  const stamp = h("span", { class: "sr-tlp", "data-tlp": tlp }, `TLP:${tlp}`);
  top.append(logo, title, stamp);
  return top;
}

function buildBar(kf: Keyframes): Omit<PlayerUi, "mapHost" | "card"> & { bar: HTMLDivElement } {
  const bar = h("div", { class: "sr-bar" });
  const buttons = {
    home: h("button", { title: "First (Home)", "aria-label": "First" }, "⏮"),
    back: h("button", { title: "Back (←)", "aria-label": "Back" }, "◀"),
    play: h("button", { class: "play", title: "Play/pause (space)", "aria-label": "Play" }, "▶"),
    fwd: h("button", { title: "Forward (→)", "aria-label": "Forward" }, "▶▶"),
    end: h("button", { title: "Last (End)", "aria-label": "Last" }, "⏭"),
    loop: h("button", { title: "Loop" }, "Loop"),
    each: h("button", { title: "Pause on each step" }, "Pause each"),
    firstContact: h("button", { title: "Jump to first red-to-blue contact" }, "First contact"),
    full: h("button", { title: "Presentation mode (F)" }, "⛶"),
  };
  const clock = h("div", { class: "sr-clock" });
  const slider = h("input", { type: "range", min: "0", max: "1000", value: "0", "aria-label": "Scrub" });
  const speed = buildSpeed();
  const { home, back, play, fwd, end, loop, each, firstContact, full } = buttons;
  bar.append(home, back, play, fwd, end, clock, slider, speed, loop, each);
  if (kf.first_contact_step) bar.append(firstContact);
  bar.append(full);
  return { bar, clock, slider, speed, buttons };
}

function buildSpeed(): HTMLSelectElement {
  const speed = h("select", { "aria-label": "Speed" });
  for (const s of SPEEDS) {
    const o = h("option", { value: s }, s.charAt(0).toUpperCase() + s.slice(1));
    if (s === "normal") o.selected = true;
    speed.append(o);
  }
  return speed;
}

function buildFoot(root: HTMLElement, kf: Keyframes, tlp: string): HTMLDivElement {
  return h(
    "div",
    { class: "sr-foot" },
    `${root.dataset.org || ""} · TLP:${tlp} · generated ${kf.generated_at || ""} · plays offline`,
  );
}
