// Keeping the board's queries fresh: after the page's own edits, and on live messages.
import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useLive, useLiveInvalidate, type LiveMessage } from "@shared/live";
import { boardKeys, isCardPost, qk, workspaceKeys } from "../../data";

/** A card was posted or edited on the board. */
const CARD_MESSAGE = "card";
/** The team's plan changed, or the board's links to it: the workspace frame reloads what shows it. */
const PLAN_MESSAGE = "plan";
/** Board messages that refresh only what they change: presence and card locks (handled below), cards, and the board's
 * place on the plan. */
const OWN_REFRESH = ["presence", "lock", CARD_MESSAGE, PLAN_MESSAGE];

/** Whether a live message refetches everything the board and its workspace show. A board message
 * does, except presence, a card lock and a card (which refresh only what they change). A workspace
 * message does, except one about this board, which comes with a board message of its own, a
 * card posted on another board, which changes nothing here (DEV.md quirk 19), and one about the plan. */
function refreshesAll(m: LiveMessage, invId: string): boolean {
  if (m.topic.startsWith("inv:")) return !OWN_REFRESH.includes(m.type);
  return m.investigation_id !== invId && m.type !== PLAN_MESSAGE && !isCardPost(m);
}

/** Subscribes the board to its live topics and returns `changed`, which refetches everything
 * the board and its workspace show (call it after an edit). Its promise settles once they have
 * reloaded (or failed to): an action awaits it to keep its button busy until the screen shows the
 * edit. Live messages refetch what `refreshesAll` says; a card posted or edited on this board, the
 * commonest message by far, refetches only the cards, the header (counts, members, activity) and an
 * open report's discussion: before, every post refetched about 17 queries on every board open in
 * the workspace. */
export function useBoardRefresh(invId: string, wsId: string): () => Promise<void> {
  const qc = useQueryClient();
  const changed = useCallback(async () => {
    await Promise.all([...boardKeys(invId), ...workspaceKeys(wsId)].map((k) => qc.invalidateQueries({ queryKey: k })));
  }, [invId, wsId, qc]);
  useLiveInvalidate([`inv:${invId}`], [qk.board(invId), qk.cards(invId), ["ttp"], qk.coachStatus], {
    filter: (m) => m.type === CARD_MESSAGE,
  });
  useLiveInvalidate([`inv:${invId}`, `ws:${wsId}`], [...boardKeys(invId), ...workspaceKeys(wsId)], {
    filter: (m) => refreshesAll(m, invId),
  });
  useLive([`inv:${invId}`], (m) => {
    if (m.type === "lock") void qc.invalidateQueries({ queryKey: qk.cards(invId) });
  });
  return changed;
}
