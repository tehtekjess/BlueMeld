// A card's edit history as rows of a DiffTable: each editing session, the text before it beside the text it left.
import { markLines, type DiffHeads, type DiffRow } from "../diff";
import { fmtTime } from "../format";
import type { CardHistory } from "../types";

/** The history table's column headings. */
export const HISTORY_HEADS: DiffHeads = { label: "Edited", from: "Before", to: "After" };

/** One row per editing session, newest first: who edited and when, the text before the session, and the text it
 * left (the next newer session's earlier text, or the card's text now), each with the lines the other lacks marked. */
export function historyRows(history: CardHistory): DiffRow[] {
  return history.revisions.map((r, i) => {
    const after = history.revisions[i - 1]?.body ?? history.body;
    return {
      id: r.id,
      label: `${r.edited_by_name || "Unknown"} · ${fmtTime(r.edited_at)}`,
      from: { kind: "marked", change: "del", lines: markLines(r.body, after) },
      to: { kind: "marked", change: "add", lines: markLines(after, r.body) },
    };
  });
}
