// The board's keyboard shortcuts (modals/Help.tsx lists them for users).
import { api } from "@shared/api";
import { toast, toastError } from "@shared/toast";
import type { Card } from "@shared/types";
import { cardRules, TAB_ORDER, type CardRules } from "../ctx";
import { FILE_ACCEPT } from "../constants";
import type { BoardActions } from "./boardActions";
import type { BoardPage } from "./useBoardPage";

export type KeyHandler = (e: KeyboardEvent) => void;
export type KeyMap = Record<string, KeyHandler>;

/** The card writes from the keyboard in flight (T, O), by key and card. */
export type KeyWrites = Set<string>;

/** Run a card write from a key, unless the same one is in flight: a second press waits until the first
 * is answered and the board has reloaded, so it neither repeats it nor acts on the stale card. */
function once(writing: KeyWrites, key: string, write: () => Promise<void>): void {
  if (writing.has(key)) return;
  writing.add(key);
  void write()
    .catch(toastError)
    .finally(() => writing.delete(key));
}

/** T: pin or unpin the current card. */
function togglePin(p: BoardPage, card: Card, writing: KeyWrites): void {
  once(writing, `pin ${card.id}`, async () => {
    await api.patch(`/cards/${card.id}`, { pinned: !card.pinned });
    await p.changed();
  });
}

/** O: promote the current card to evidence. */
function promote(p: BoardPage, card: Card, writing: KeyWrites): void {
  once(writing, `promote ${card.id}`, async () => {
    await api.post(`/cards/${card.id}/promote-evidence`, {});
    toast("Promoted to evidence: hashed and immutable");
    await p.changed();
  });
}

/** Escape: close the topmost thing: the peek, the TTP drawer, the selection, the cursor. */
function escape(p: BoardPage): void {
  if (p.peekId) p.setPeekId(null);
  else if (p.ttpId) p.openTtp(null);
  else if (p.selection.sel.events.length || p.selection.sel.cards.length) p.selection.clear();
  else p.cursor.select(null);
}

/** T, Alt+T and Shift+T share a key: tag the selection, report as TTP, or pin the card. */
function tKey(p: BoardPage, a: BoardActions, pin: () => void): KeyHandler {
  return (e) => {
    if (e.altKey) {
      if (p.can.edit) p.tagging.tagSelection();
      return;
    }
    if (e.shiftKey) {
      a.reportAsTtp();
      return;
    }
    pin();
  };
}

/** The shortcuts that act on the card under the cursor (T, X, M, O): each asks `cardRules`. The ones
 * that write (T, O) ignore the key's auto-repeat, and a press while the same write is in flight, so
 * holding or pressing the key again sends one request. */
function cardKeys(p: BoardPage, a: BoardActions, writing: KeyWrites): KeyMap {
  const card = p.cursor.selectedCard;
  const perms = p.board.data?.permissions;
  const rules: CardRules | null = card && perms ? cardRules({ perms }, card) : null;
  return {
    t: (e) => {
      if (e.repeat) return;
      tKey(p, a, () => {
        if (card && rules?.pin) togglePin(p, card, writing);
      })(e);
    },
    x: () => {
      if (card && rules?.select) p.selection.toggle("cards", card.id);
    },
    m: () => {
      if (p.can.edit && card) a.suggestEvents(card.id);
    },
    o: (e) => {
      if (card && rules?.promote && !e.repeat) promote(p, card, writing);
    },
  };
}

/** The shortcuts that open a dialog, each when its quick-bar button would be enabled. */
function dialogKeys(p: BoardPage): KeyMap {
  const can = p.can;
  return {
    e: () => {
      if (can.edit) p.setModal({ t: "event", draft: {} });
    },
    f: () => {
      if (can.edit) p.setModal({ t: "findings" });
    },
    n: () => {
      if (can.adjacency) p.setModal({ t: "adjacent" });
    },
    h: () => {
      if (can.teamPost) p.setModal({ t: "hypothesis" });
    },
    c: () => {
      if (can.coach) p.setModal({ t: "coach" });
    },
    g: () => {
      if (can.teamPost) p.setModal({ t: "gold", cardId: p.cursor.selected });
    },
    a: () => {
      if (can.raiseAction) p.setModal({ t: "action" });
    },
    l: () => {
      if (can.link) p.setModal({ t: "link" });
    },
    "?": () => p.setModal({ t: "help" }),
  };
}

/** Every board shortcut, over the page's current state. Alt+T is bound to `i` by the caller. `writing`
 * holds the card writes in flight across renders (a ref's Set). */
export function boardKeyMap(p: BoardPage, a: BoardActions, writing: KeyWrites): KeyMap {
  const tabKeys: KeyMap = Object.fromEntries(TAB_ORDER.map((t, i) => [String(i + 1), () => p.setTab(t)]));
  return {
    v: () => {
      if (p.can.post) p.composer.current?.focus();
    },
    s: () => {
      if (p.can.attach) p.composer.current?.pickFile(FILE_ACCEPT);
    },
    i: () => {
      if (p.can.edit) p.tagging.tagSelection();
    },
    p: () => void a.openReplay(),
    j: () => p.cursor.move(1),
    k: () => p.cursor.move(-1),
    Escape: () => escape(p),
    ...cardKeys(p, a, writing),
    ...dialogKeys(p),
    ...tabKeys,
    "0": () => {
      if (p.pane.place === "board") p.pane.fold();
      else if (p.pane.place === "folded") p.pane.unfold();
      else p.pane.putBack();
    },
  };
}
