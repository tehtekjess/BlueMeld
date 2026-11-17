// The board's dialogs: which one is open, and what it was opened on.
import type { ActionRequest, Card, Keyframes } from "@shared/types";
import type { OtherBoard } from "../ctx";
import type { EventDraft } from "../forms/eventDraft";
import type { ActionPreset } from "../modals/ActionForm";

/** A dialog that needs nothing beyond its kind. */
type Plain = object;

/** Each dialog, with what it is opened on. */
export interface ModalMap {
  event: { draft: EventDraft };
  hypothesis: Plain;
  coach: Plain;
  gold: { cardId?: string | null };
  action: { preset?: ActionPreset };
  resubmit: { ar: ActionRequest };
  link: Plain;
  suggest: { cardId: string };
  chooseCard: Plain;
  replay: { kf: Keyframes };
  tombstone: { card: Card };
  close: Plain;
  reopen: Plain;
  /** Place the board on legal hold (`on`), or lift its hold. */
  legalHold: { on: boolean };
  adjacent: Plain;
  consolidate: { other: OtherBoard };
  newTtp: { eventIds: string[]; cardIds: string[] };
  help: Plain;
  /** "Add findings": paste what a search or a tool found, review it, save it all at once. */
  findings: Plain;
  /** "Log a check": a search that found nothing, or couldn't be run. */
  check: Plain;
  /** A query card's search details: the time span it searched and a link to it. */
  search: { card: Card };
}

export type ModalKind = keyof ModalMap;
/** One dialog: its kind `t` and what it is opened on. */
export type ModalOf<K extends ModalKind> = { t: K } & ModalMap[K];
/** The open dialog. */
export type ModalState = { [K in ModalKind]: ModalOf<K> }[ModalKind];
