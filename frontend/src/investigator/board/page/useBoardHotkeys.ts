// Binding the board's shortcuts.
import { useHotkeys } from "@shared/ui/hotkeys";
import type { KeyMap } from "./boardKeys";

/** Bind the keys of `map`, and Alt+T, which does what I does (it works while typing too). */
export function useBoardHotkeys(map: KeyMap): void {
  useHotkeys({ ...map, "alt+t": (e) => map.i?.(e) });
}
