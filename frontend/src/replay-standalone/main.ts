// Standalone HTML replay: the backend inlines this bundle and the keyframe JSON into one file
// that plays offline (no network, no framework). TLP is stamped on the frame.

import baseCss from "../shared/styles/base.css?inline";
import baseElementsCss from "../shared/styles/base-elements.css?inline";
import mapCss from "../shared/map/map.css?inline";
import { NetworkCanvas } from "../shared/map/NetworkCanvas";
import { ReplayEngine } from "../shared/replay/engine";
import type { Keyframes } from "../shared/types";
import { clockText, deviceKey, renderCard } from "./card";
import { SLIDER_STEPS, wireControls } from "./controls";
import { buildPlayer } from "./layout";
import standaloneCss from "./standalone.css?inline";

function boot(): void {
  const root = document.getElementById("bluemeld-replay");
  const data = document.getElementById("bluemeld-keyframes");
  if (!root || !data) return;
  const style = document.createElement("style");
  style.textContent = baseCss + baseElementsCss + mapCss + standaloneCss;
  document.head.appendChild(style);
  const kf = JSON.parse(data.textContent || "{}") as Keyframes;
  const tlp = root.dataset.tlp || kf.tlp || "";
  const ui = buildPlayer(root, kf, tlp);
  const canvas = new NetworkCanvas(ui.mapHost, { interactive: true, draggable: false, tooltip: true });
  const key = deviceKey(kf.nodes);
  const engine = new ReplayEngine(kf, canvas);
  const total = kf.steps.length;

  engine.subscribe((s, step) => {
    ui.buttons.play.textContent = s.playing ? "❚❚" : "▶";
    ui.buttons.loop.className = s.loop ? "on" : "";
    ui.buttons.each.className = s.pauseEach ? "on" : "";
    ui.clock.textContent = clockText(s.index, total, step);
    ui.slider.value = String(s.index > 0 ? Math.round(engine.position(s.index) * SLIDER_STEPS) : 0);
    renderCard(ui.card, step, total, key);
  });
  wireControls(ui, engine, root);
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
else boot();
