import type { ReactElement } from "react";
import { ToggleLeft, ToggleRight } from "lucide-react";
import { api } from "./api";
import { useRefreshMe } from "./auth";
import { useAdvancedTools } from "./useAdvancedTools";
import { useLatestChoice } from "./ui/useLatestSave";

/** What the switch folds away, for its tooltip (SPEC Part 9 lists them). */
const WHAT_IT_SHOWS =
  "Off keeps the board simpler: adjacency, replay and linking move into More, key hints and the mind map are hidden. Keys still work.";

/**
 * Show advanced tools: the signed-in person's own switch, saved for them on the server (PATCH /me), so it
 * follows them to every browser. It shows the new choice at once, then reloads the person so every screen
 * follows it; a failed save is toasted and the switch goes back. The user menu and the board's More menu
 * both offer it.
 */
export function AdvancedToolsSwitch(): ReactElement {
  const shown = useAdvancedTools();
  const refreshMe = useRefreshMe();
  const choice = useLatestChoice(shown, async (on: boolean) => {
    await api.patch("/me", { show_advanced_tools: on });
    await refreshMe();
  });
  return (
    <button
      type="button"
      role="switch"
      aria-checked={choice.value}
      onClick={() => choice.choose(!choice.value)}
      title={WHAT_IT_SHOWS}
    >
      {choice.value ? <ToggleRight size={15} /> : <ToggleLeft size={15} />} Show advanced tools
    </button>
  );
}
