// Hooks behind the replay player: the canvas and engine it drives, which of several mounted
// players answers the keyboard, presentation (full-screen) mode, and the keyboard shortcuts.
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { NetworkCanvas } from "../map/NetworkCanvas";
import type { Keyframes, Step } from "../types";
import { ReplayEngine, type EngineState } from "./engine";

/** With autoplay, play starts this long after the map is drawn. */
const AUTOPLAY_DELAY_MS = 400;
/** After entering or leaving full screen, the map refits once the new size has settled. */
const REFIT_DELAY_MS = 60;
/** Keys typed into these never drive the player. */
const TYPING_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);

/** A ref that always holds the latest value, for effects that must not re-run when it changes. */
export function useLatest<T>(value: T): RefObject<T> {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}

// Several players can be mounted at once (the actor page's inline player and its full-screen
// copy): only the one opened last answers the keyboard.
const activePlayers: symbol[] = [];

/** Register this player; the returned function says whether it was opened last. */
export function useActivePlayer(): () => boolean {
  const idRef = useRef(Symbol("replay-player"));
  useEffect(() => {
    const id = idRef.current;
    activePlayers.push(id);
    return () => {
      const i = activePlayers.lastIndexOf(id);
      if (i >= 0) activePlayers.splice(i, 1);
    };
  }, []);
  return useCallback(() => activePlayers.at(-1) === idRef.current, []);
}

/** The map, the engine that plays the keyframes on it, and the engine's state. */
export interface ReplayHandle {
  mapRef: RefObject<HTMLDivElement | null>;
  engineRef: RefObject<ReplayEngine | null>;
  canvasRef: RefObject<NetworkCanvas | null>;
  state: EngineState | null;
  step: Step | null;
}

/** Draw the map in `mapRef` and play `keyframes` on it; both are rebuilt when the keyframes
 * change (band titles and autoplay are read then). */
export function useReplayEngine(
  keyframes: Keyframes,
  options: { bandTitles?: { red?: string; grey?: string; blue?: string }; autoPlay?: boolean },
): ReplayHandle {
  const mapRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<ReplayEngine | null>(null);
  const canvasRef = useRef<NetworkCanvas | null>(null);
  const [state, setState] = useState<EngineState | null>(null);
  const [step, setStep] = useState<Step | null>(null);
  const opts = useLatest(options);

  useEffect(() => {
    if (!mapRef.current) return;
    const canvas = new NetworkCanvas(mapRef.current, {
      interactive: true,
      draggable: false,
      bandTitles: opts.current.bandTitles,
      tooltip: true,
    });
    const engine = new ReplayEngine(keyframes, canvas);
    canvasRef.current = canvas;
    engineRef.current = engine;
    const off = engine.subscribe((s, st) => {
      setState({ ...s });
      setStep(st);
    });
    const autoPlay = opts.current.autoPlay ? setTimeout(() => engine.play(), AUTOPLAY_DELAY_MS) : undefined;
    return () => {
      clearTimeout(autoPlay); // a player closed before autoplay must not start playing on the removed map
      off();
      engine.destroy();
      canvas.destroy();
    };
  }, [keyframes, opts]);

  return { mapRef, engineRef, canvasRef, state, step };
}

/** Presentation mode: the player full screen. Where the browser refuses full screen, the
 * player's own presentation styling toggles instead. */
export function usePresentation(
  rootRef: RefObject<HTMLDivElement | null>,
  { engineRef, canvasRef }: Pick<ReplayHandle, "engineRef" | "canvasRef">,
): { present: boolean; togglePresent: () => Promise<void> } {
  const [present, setPresent] = useState(false);

  useEffect(() => {
    const refit = () => {
      const eng = engineRef.current;
      if (!eng) return;
      canvasRef.current?.fit(eng.state.fitAll || !eng.step ? null : eng.step.camera.fit, false);
    };
    const onFs = () => {
      setPresent(document.fullscreenElement === rootRef.current);
      setTimeout(refit, REFIT_DELAY_MS);
    };
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, [rootRef, engineRef, canvasRef]);

  const togglePresent = useCallback(async () => {
    const el = rootRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      return;
    }
    // Not every browser (nor jsdom) has the Fullscreen API.
    if (typeof el.requestFullscreen !== "function") return;
    await el.requestFullscreen().catch(() => setPresent((p) => !p));
  }, [rootRef]);

  return { present, togglePresent };
}

const KEY_ACTIONS: ReadonlyMap<string, (eng: ReplayEngine) => void> = new Map([
  [" ", (eng: ReplayEngine) => eng.toggle()],
  [
    "ArrowRight",
    (eng: ReplayEngine) => {
      eng.pause();
      eng.forward();
    },
  ],
  [
    "ArrowLeft",
    (eng: ReplayEngine) => {
      eng.pause();
      eng.back();
    },
  ],
  ["Home", (eng: ReplayEngine) => eng.home()],
  ["End", (eng: ReplayEngine) => eng.end()],
]);

function isTyping(e: KeyboardEvent): boolean {
  return e.target instanceof HTMLElement && TYPING_TAGS.has(e.target.tagName);
}

/** Whether a dialog (an overlay other than a replay host) covers this player. */
function isCovered(root: HTMLDivElement | null): boolean {
  return !!document.querySelector(".overlay:not(.rp-host)") && !root?.closest(".overlay");
}

/** Space plays and pauses, the arrows step, Home and End jump, F toggles presentation mode. Only
 * the topmost player answers, and not while focus is in a field or a dialog covers it. */
export function useReplayKeys({
  rootRef,
  engineRef,
  isTopmost,
  togglePresent,
}: {
  rootRef: RefObject<HTMLDivElement | null>;
  engineRef: RefObject<ReplayEngine | null>;
  isTopmost: () => boolean;
  togglePresent: () => Promise<void>;
}): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isTopmost() || isTyping(e) || isCovered(rootRef.current)) return;
      const eng = engineRef.current;
      if (!eng) return;
      const presentKey = e.key === "f" || e.key === "F";
      const action = KEY_ACTIONS.get(e.key);
      if (!action && !presentKey) return;
      e.preventDefault();
      if (action) action(eng);
      else void togglePresent();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [rootRef, engineRef, isTopmost, togglePresent]);
}
