// Sentences the board page shows about itself.
import type { BoardHeader } from "@shared/types";

/** Why the composer is read-only on this board, or undefined when it says nothing special. */
export function readOnlyReason(b: BoardHeader): string | undefined {
  if (b.archived)
    return "The incident is archived: this board and everything on it are read-only. An administrator can unarchive it.";
  const status = b.investigation.raw_status;
  if (status === "merged") return "This board was consolidated into another; its cards live on there.";
  if (status === "closed")
    return "This board is closed: its cards, events, observables, and evidence are read-only. Links, consolidation, and withdrawing or reopening its TTP reports still work, and its action requests carry on. A lead can reopen it.";
  if (!b.permissions.team && !b.permissions.intel) return "Read-only.";
  return undefined;
}
