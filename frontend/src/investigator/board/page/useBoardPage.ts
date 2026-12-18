// The investigation board's state, for the page and its parts.
import { useEffect, useRef, useState, type RefObject } from "react";
import { useSearchParams } from "react-router-dom";
import type { UseQueryResult } from "@tanstack/react-query";
import type { BoardHeader, Card, TTPReport } from "@shared/types";
import { useBoard, useCards, useTTPReport } from "../../data";
import type { OtherBoard, SideTab } from "../ctx";
import type { ComposerHandle } from "../stream/Composer";
import { abilitiesOn, type Abilities } from "./abilities";
import type { ModalState } from "./modalState";
import { useBoardRefresh } from "./useBoardRefresh";
import { useCardCursor, type CardCursor } from "./useCardCursor";
import { useHopTrail, type HopTrail } from "./useHopTrail";
import { usePasteHandoff } from "./usePasteHandoff";
import { usePresence, type PresenceEntry } from "./usePresence";
import { useSidePane, type SidePane } from "./useSidePane";
import { useTagging, type Tagging } from "./useTagging";
import { useTtpSelection, type TtpSelection } from "./ttpSelection";

const NO_CARDS: Card[] = [];

export interface BoardPage {
  invId: string;
  wsId: string;
  board: UseQueryResult<BoardHeader>;
  cards: UseQueryResult<Card[]>;
  /** The board's cards (none while they load). */
  cardList: Card[];
  /** Refetch everything the board shows: call it after an edit. Settles once it has reloaded. */
  changed: () => Promise<void>;
  can: Abilities;
  composer: RefObject<ComposerHandle | null>;
  streamRef: RefObject<HTMLElement | null>;
  /** The card this user is writing in the composer (hidden from the stream until it is done). */
  draftCardId: string | null;
  setDraftCardId: (id: string | null) => void;
  replyTo: Card | null;
  setReplyTo: (c: Card | null) => void;
  presence: PresenceEntry[];
  modal: ModalState | null;
  setModal: (m: ModalState | null) => void;
  peekId: string | null;
  setPeekId: (id: string | null) => void;
  tab: SideTab;
  setTab: (t: SideTab) => void;
  /** Where the side pane is, and moving it. */
  pane: SidePane;
  /** The TTP report open in the drawer (`?ttp=`). */
  ttpId: string | null;
  openTtp: (id: string | null) => void;
  /** The open report, when it is a draft this user can add the selection to. */
  draft: TTPReport | null;
  cursor: CardCursor;
  tagging: Tagging;
  selection: TtpSelection;
  trail: HopTrail;
}

/** `?ttp=`: the TTP report open in the drawer. */
function useTtpParam(): { ttpId: string | null; openTtp: (id: string | null) => void } {
  const [params, setParams] = useSearchParams();
  const openTtp = (id: string | null): void =>
    setParams((p) => {
      const n = new URLSearchParams(p);
      if (id) n.set("ttp", id);
      else n.delete("ttp");
      return n;
    });
  return { ttpId: params.get("ttp"), openTtp };
}

function boardRef(b: BoardHeader | undefined): OtherBoard | null {
  return b ? { id: b.investigation.id, number: b.investigation.number, title: b.investigation.title } : null;
}

/** Everything the board page keeps: queries, the open dialog and drawers, the selection, the
 * tag menu, presence, and the hop breadcrumbs. It is one board's: the page mounts afresh for
 * another board (InvestigationPage), so none of it carries over. */
export function useBoardPage(invId: string, wsId: string, o: { inWindow?: boolean } = {}): BoardPage {
  const board = useBoard(invId);
  const cards = useCards(invId);
  const changed = useBoardRefresh(invId, wsId);
  const composer = useRef<ComposerHandle | null>(null);
  const streamRef = useRef<HTMLElement | null>(null);
  const [draftCardId, setDraftCardId] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<Card | null>(null);
  const presence = usePresence(invId, draftCardId, !o.inWindow);
  const [modal, setModal] = useState<ModalState | null>(null);
  const [peekId, setPeekId] = useState<string | null>(null);
  const { ttpId, openTtp } = useTtpParam();
  const selection = useTtpSelection(invId);
  const draftQ = useTTPReport(ttpId);
  const cardList = cards.data ?? NO_CARDS;
  const can = abilitiesOn(board.data);
  const cursor = useCardCursor({ invId, cards: cardList, draftCardId });
  const tagging = useTagging({ invId, canTag: can.edit, cardsById: cursor.cardsById, streamRef });
  const pane = useSidePane(`/app/w/${wsId}/i/${invId}`, !!o.inWindow, (m) => {
    if (m.t === "ready") pane.say({ t: "selection", sel: selection.sel });
    else if (m.t === "toggleEvent") selection.toggle("events", m.id);
    else if (m.t === "openTtp") openTtp(m.id);
    else if (m.t === "focusCard") cursor.focus(m.id);
  });
  const say = pane.say;
  useEffect(() => say({ t: "selection", sel: selection.sel }), [say, selection.sel]);
  const trail = useHopTrail({ wsId, invId, here: boardRef(board.data) });
  usePasteHandoff(invId, composer);
  const draft = draftQ.data?.editable && draftQ.data.id === ttpId && can.edit ? draftQ.data : null;
  return {
    invId,
    wsId,
    board,
    cards,
    cardList,
    changed,
    can,
    composer,
    streamRef,
    presence,
    draftCardId,
    setDraftCardId,
    replyTo,
    setReplyTo,
    modal,
    setModal,
    peekId,
    setPeekId,
    tab: pane.tab,
    setTab: pane.setTab,
    pane,
    ttpId,
    openTtp,
    draft,
    cursor,
    tagging,
    selection,
    trail,
  };
}
