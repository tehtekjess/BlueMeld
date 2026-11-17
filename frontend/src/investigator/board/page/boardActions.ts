// The board's actions that start from the page: the keyboard, the quick bar, and the context.
import { api } from "@shared/api";
import { toast, toastError } from "@shared/toast";
import type { Keyframes } from "@shared/types";
import { suggestsEvents } from "../ctx";
import { addToReport, ttpSeed } from "./ttpSelection";
import type { BoardPage } from "./useBoardPage";

export interface BoardActions {
  /** Shift+T: the "Report as TTP" dialog, seeded from the selection (or the current card). */
  reportAsTtp: () => void;
  /** Add the selection to the open draft TTP report. */
  addSelectionToDraft: () => Promise<void>;
  /** M: "Make events" from a card. */
  suggestEvents: (cardId: string) => void;
  /** The Events tab's "Suggest events": the current card, or a choice of cards. */
  suggestFromPane: () => void;
  /** Link another board as related. */
  link: (otherId: string) => Promise<void>;
  /** P: the draft replay of the board's events. */
  openReplay: () => Promise<void>;
}

function reportAsTtp(p: BoardPage): void {
  if (!p.can.reportTtp) {
    toast("Reporting TTPs is for the team while the board is open");
    return;
  }
  p.setModal({ t: "newTtp", ...ttpSeed(p.selection.sel, p.cursor.selectedCard, p.cursor.cardsById) });
}

async function addSelectionToDraft(p: BoardPage): Promise<void> {
  const draft = p.draft;
  if (!draft) return;
  try {
    await addToReport(draft.id, p.selection.sel, p.cursor.cardsById);
    toast(`Added to ${draft.key}`);
    p.selection.clear();
    await p.changed();
  } catch (e) {
    toastError(e);
  }
}

async function linkBoard(p: BoardPage, otherId: string): Promise<void> {
  try {
    await api.post(`/investigations/${p.invId}/links`, { to_id: otherId, relation: "related" });
    toast("Linked as related");
    await p.changed();
  } catch (e) {
    toastError(e);
  }
}

async function openReplay(p: BoardPage): Promise<void> {
  try {
    const kf = await api.get<Keyframes>(`/investigations/${p.invId}/replay`);
    if (!kf.steps.length) {
      toast("No events to replay yet");
      return;
    }
    p.setModal({ t: "replay", kf });
  } catch (e) {
    toastError(e);
  }
}

/** The page's actions over its current state. Each one reports its own failure (a toast). */
export function boardActions(p: BoardPage): BoardActions {
  const suggestEvents = (cardId: string): void => p.setModal({ t: "suggest", cardId });
  const suggestFromPane = (): void => {
    const card = p.cursor.selectedCard;
    if (card && suggestsEvents(card)) suggestEvents(card.id);
    else p.setModal({ t: "chooseCard" });
  };
  return {
    reportAsTtp: () => reportAsTtp(p),
    addSelectionToDraft: () => addSelectionToDraft(p),
    suggestEvents,
    suggestFromPane,
    link: (otherId) => linkBoard(p, otherId),
    openReplay: () => openReplay(p),
  };
}
