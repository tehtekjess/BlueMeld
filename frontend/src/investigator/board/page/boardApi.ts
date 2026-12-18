// The board context's value: what every part of the board can read and do.
import type { BoardHeader } from "@shared/types";
import type { BoardApi } from "../ctx";
import type { BoardActions } from "./boardActions";
import type { BoardPage } from "./useBoardPage";
import { reveal } from "./reveal";

/** The context for the loaded board `b`. */
export function boardApi(p: BoardPage, a: BoardActions, b: BoardHeader): BoardApi {
  return {
    invId: p.invId,
    wsId: p.wsId,
    board: b,
    perms: b.permissions,
    labels: b.labels,
    changed: p.changed,
    ttpId: p.ttpId,
    openTtp: p.openTtp,
    openEvent: (draft) => p.setModal({ t: "event", draft: draft ?? {} }),
    openTag: p.tagging.openTag,
    focusCard: p.cursor.focus,
    setTab: p.setTab,
    reveal: (ref) => {
      // what shows in the pane shows in its window, when it has one
      if (p.pane.place === "window" && ref.kind !== "card" && ref.kind !== "ttp") p.pane.say({ t: "reveal", ref });
      else reveal({ focusCard: p.cursor.focus, openTtp: p.openTtp, setTab: p.setTab }, ref);
    },
    selection: p.selection.sel,
    toggleEvent: (id) => p.selection.toggle("events", id),
    toggleCard: (id) => p.selection.toggle("cards", id),
    clearSelection: p.selection.clear,
    reportAsTtp: a.reportAsTtp,
    suggestEvents: a.suggestEvents,
    adjacency: {
      hop: p.trail.hop,
      peek: p.setPeekId,
      link: (otherId) => a.link(otherId),
      consolidate: (other) => p.setModal({ t: "consolidate", other }),
    },
  };
}
