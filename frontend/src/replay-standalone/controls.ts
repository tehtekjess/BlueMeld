// The standalone replay's controls: the transport buttons, the scrubber, the options and the
// keyboard, all driving the shared replay engine.
import type { ReplayEngine, Speed } from "../shared/replay/engine";
import type { PlayerUi } from "./layout";

/** The scrubber's resolution: positions run from 0 to this (its `max`). */
export const SLIDER_STEPS = 1000;

/** Keys typed into these never drive the player. */
const TYPING_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);

/** Keys act on the player unless focus is in a text field, a select or the slider (as in the app). */
export function ignoresKey(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (TYPING_TAGS.has(target.tagName) || target.isContentEditable);
}

/** Enter or leave full screen (where the browser has the Fullscreen API). */
function toggleFullscreen(root: HTMLElement): void {
  if (document.fullscreenElement) void document.exitFullscreen();
  else if (typeof root.requestFullscreen === "function") void root.requestFullscreen();
}

const KEY_ACTIONS: ReadonlyMap<string, (engine: ReplayEngine, root: HTMLElement) => void> = new Map([
  [" ", (engine: ReplayEngine) => engine.toggle()],
  [
    "ArrowRight",
    (engine: ReplayEngine) => {
      engine.pause();
      engine.forward();
    },
  ],
  [
    "ArrowLeft",
    (engine: ReplayEngine) => {
      engine.pause();
      engine.back();
    },
  ],
  ["Home", (engine: ReplayEngine) => engine.home()],
  ["End", (engine: ReplayEngine) => engine.end()],
  ["f", (_engine: ReplayEngine, root: HTMLElement) => toggleFullscreen(root)],
  ["F", (_engine: ReplayEngine, root: HTMLElement) => toggleFullscreen(root)],
]);

/** Connect the buttons, the scrubber, the speed select and the keyboard to the engine. */
export function wireControls(ui: PlayerUi, engine: ReplayEngine, root: HTMLElement): void {
  const b = ui.buttons;
  b.home.onclick = () => engine.home();
  b.back.onclick = () => {
    engine.pause();
    engine.back();
  };
  b.play.onclick = () => engine.toggle();
  b.fwd.onclick = () => {
    engine.pause();
    engine.forward();
  };
  b.end.onclick = () => engine.end();
  ui.slider.oninput = () => {
    engine.pause();
    engine.goTo(engine.stepAt(Number(ui.slider.value) / SLIDER_STEPS));
  };
  ui.speed.onchange = () => engine.set({ speed: ui.speed.value as Speed });
  b.loop.onclick = () => engine.set({ loop: !engine.state.loop });
  b.each.onclick = () => engine.set({ pauseEach: !engine.state.pauseEach });
  b.firstContact.onclick = () => engine.jumpToFirstContact();
  b.full.onclick = () => toggleFullscreen(root);
  window.addEventListener("keydown", (e) => {
    if (ignoresKey(e.target)) return;
    if (e.key === " ") e.preventDefault();
    KEY_ACTIONS.get(e.key)?.(engine, root);
  });
}
