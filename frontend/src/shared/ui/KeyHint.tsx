import type { ReactElement } from "react";
import { useAdvancedTools } from "../useAdvancedTools";

/** A shortcut's hint beside a control ("⇧T"). Hidden while the person hides the advanced tools (SPEC
 * Part 9); the key itself still works. `className` styles it (the quick bar's `qb-key`). */
export function KeyHint({ k, className = "kbd" }: { k: string; className?: string }): ReactElement | null {
  return useAdvancedTools() ? <span className={className}>{k}</span> : null;
}
