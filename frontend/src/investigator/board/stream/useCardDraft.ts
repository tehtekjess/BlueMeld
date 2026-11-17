// The composer's card: typing autosaves it on every pause, Enter finishes it.
import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorText } from "@shared/api";
import { latestSaver, type LatestSaver } from "@shared/latestSave";
import { toast, toastError } from "@shared/toast";
import type { Card } from "@shared/types";
import { LOCK_RENEW_MS } from "../constants";

/** The pause after the last keystroke before the card saves. */
const AUTOSAVE_DELAY_MS = 500;
/** An @coach mention: the coach answers the card. */
export const COACH_MENTION = /(^|\s)@coach\b/i;

export type ComposerMode = "note" | "excerpt" | "query";
/** Where the draft's last save stands; "failed" keeps the text in the box to try again. */
export type SaveState = "idle" | "saving" | "saved" | "failed";

export interface DraftOptions {
  invId: string;
  /** The card kind and, for a query, its platform: read when the card is first saved. */
  mode: ComposerMode;
  platform: string;
  replyTo?: Card | null;
  onDraftCard?: (id: string | null) => void;
  onChanged: () => void;
  /** After Enter: the reply is done and the kind may change again. */
  onFinished: () => void;
}

export interface CardDraft {
  text: string;
  saving: SaveState;
  /** The card exists already, so its kind is fixed until it is finished. */
  locked: boolean;
  /** Typing: show the text and save it after a pause. */
  change: (v: string) => void;
  /** Put text in the box (a hand-off), to be saved like typed text. */
  put: (v: string) => void;
  /** Enter or Done: save what is left and start a new card. When the save fails, the text and the card
   * stay; a second press while one is finishing does nothing. */
  finish: () => Promise<void>;
}

interface Saved {
  card: Card;
  mention: boolean;
}

/** Create the card with the first text. The server asks the coach about an @coach mention (or
 * says why it can't): `mention` records that it already did. */
async function createCard(o: DraftOptions, body: string): Promise<Saved> {
  const card = await api.post<Card & { coach_skipped?: string }>(`/investigations/${o.invId}/cards`, {
    body,
    kind: o.mode,
    meta: o.mode === "query" ? { platform: o.platform } : {},
    reply_to_id: o.replyTo?.id || undefined,
  });
  if (card.coach_skipped) toast(`Your card is saved; the coach won't answer it. ${card.coach_skipped}`);
  return { card, mention: COACH_MENTION.test(body) };
}

/** After a finished card: unlock it, and ask the coach about a mention typed after the first
 * save (the server treats an update as no question). */
function wrapUp(invId: string, cardId: string, body: string, mentionAtCreate: boolean): void {
  // the lock lapses on its own if this fails
  api.del(`/cards/${cardId}/lock`).catch(() => undefined);
  if (!COACH_MENTION.test(body) || mentionAtCreate) return;
  api
    .post(`/investigations/${invId}/coach`, { message: body, reply_to_id: cardId })
    .catch((e: unknown) => toast(`Your card is saved; the coach won't answer it. ${errorText(e)}`));
}

/** The draft's bookkeeping, kept across renders. */
interface DraftState {
  cardId: string | null;
  /** The card's creation in flight, if any: later saves wait for it and update that card. */
  creating: Promise<void> | null;
  /** The latest save asked for, if any (it may be waiting for an earlier one). */
  pending: Promise<unknown> | null;
  /** The card's writes, one at a time: a write due while another is in flight waits for it, and only
   * the latest text is sent, so an older text can't land after a newer one. */
  writes: LatestSaver<string>;
  timer: number | null;
  /** The text as last typed (saves read it, not the rendered state). */
  latest: string;
  /** The card was created with an @coach mention, so the server already asked the coach. */
  mentionAtCreate: boolean;
  /** The card the draft card was created as a reply to, if any. */
  replyToId: string | null;
  /** Enter or Done is finishing the card. */
  finishing: boolean;
}

/** Create the card and remember it. */
async function createInto(s: DraftState, o: DraftOptions, body: string): Promise<void> {
  const { card, mention } = await createCard(o, body);
  s.cardId = card.id;
  s.mentionAtCreate = mention;
  s.replyToId = o.replyTo?.id ?? null;
  o.onDraftCard?.(card.id);
}

/** Create the card; later saves wait for it, then update it. */
async function createOnce(s: DraftState, o: DraftOptions, body: string): Promise<void> {
  const run = createInto(s, o, body);
  s.creating = run;
  try {
    await run;
  } finally {
    s.creating = null;
  }
}

/** Reply (or its cancel) chose another card to answer after the draft card was created. A card's reply can't
 * change once it is posted, so the card is posted again as the reply the banner shows. Not when the coach was
 * already asked about the first card: posting it again would ask twice. */
function replyChanged(s: DraftState, o: DraftOptions): boolean {
  return (o.replyTo?.id ?? null) !== s.replyToId && !s.mentionAtCreate;
}

/** Write the text: create the card, or update it. A save that starts while the card is being created
 * (Enter during the first autosave) waits for the creation, then updates that card. */
async function writeCard(s: DraftState, o: DraftOptions, body: string): Promise<void> {
  // a failed creation is shown by its own save; this one then creates the card itself
  while (s.creating) await s.creating.catch(() => undefined);
  const first = s.cardId;
  if (first && !replyChanged(s, o)) {
    await api.patch(`/cards/${first}`, { body });
    return;
  }
  await createOnce(s, o, body);
  // the card posted again as the reply replaces the user's own unfinished first one
  if (first) await api.del(`/cards/${first}`).catch(toastError);
}

/** Save the latest text (nothing to do for an empty box with no card yet), after any write in flight.
 * True when it is saved. The state shown is the last write's: an earlier one settling while a later one
 * is under way leaves "Saving…". */
async function saveDraft(s: DraftState, o: DraftOptions, setSaving: (v: SaveState) => void): Promise<boolean> {
  const body = s.latest;
  if (!body.trim() && !s.cardId) return true;
  setSaving("saving");
  const run = s.writes.save(body);
  s.pending = run;
  try {
    await run;
    if (!s.writes.busy()) setSaving("saved");
    o.onChanged();
    return true;
  } catch (e) {
    if (!s.writes.busy()) setSaving("failed");
    toastError(e);
    return false;
  }
}

/** Save what is left (or wait for the save in flight), then let the card go. False when the save
 * failed: the text and the card stay, to try again. */
async function closeDraft(s: DraftState, o: DraftOptions, save: () => Promise<boolean>): Promise<boolean> {
  if (s.timer) window.clearTimeout(s.timer);
  s.timer = null;
  const body = s.latest;
  if (body.trim()) {
    if (!(await save())) return false;
  } else if (s.pending) {
    // the box was emptied: there is nothing left to keep, and saveDraft has shown any failure
    await s.pending.catch(() => undefined);
  }
  if (s.cardId) wrapUp(o.invId, s.cardId, body, s.mentionAtCreate);
  s.cardId = null;
  s.mentionAtCreate = false;
  s.replyToId = null;
  return true;
}

/** A draft with no card yet. Its writes use the options current when each one starts. */
function newDraftState(opts: { readonly current: DraftOptions }): DraftState {
  const s: DraftState = {
    cardId: null,
    creating: null,
    pending: null,
    writes: latestSaver((body: string) => writeCard(s, opts.current, body)),
    timer: null,
    latest: "",
    mentionAtCreate: false,
    replyToId: null,
    finishing: false,
  };
  return s;
}

/** Keeps the lock of the card being written while the composer is open, renewing it as one that is still being
 * written (`writing`): a lock that lapsed would make the next save an edit (SPEC 2.2). */
function useWritingLock(s: DraftState): void {
  useEffect(() => {
    const renew = window.setInterval(() => {
      // a failed renewal is retried by the next one
      if (s.cardId) api.post(`/cards/${s.cardId}/lock`, { writing: true }).catch(() => undefined);
    }, LOCK_RENEW_MS);
    return () => window.clearInterval(renew);
  }, [s]);
}

/** The composer's draft card. The first save creates the card, later ones update it; a pending
 * save is flushed, with the latest options, when the composer unmounts. */
export function useCardDraft(o: DraftOptions): CardDraft {
  const [text, setText] = useState("");
  const [saving, setSaving] = useState<SaveState>("idle");
  const opts = useRef(o);
  opts.current = o;
  const state = useRef<DraftState | null>(null);
  state.current ??= newDraftState(opts);
  const s = state.current;
  const save = useCallback(() => saveDraft(s, opts.current, setSaving), [s]);

  useWritingLock(s);

  // flush on unmount
  useEffect(
    () => () => {
      if (s.timer) window.clearTimeout(s.timer);
      if (s.latest.trim()) void saveDraft(s, opts.current, setSaving);
    },
    [s],
  );

  const put = (v: string): void => {
    setText(v);
    s.latest = v;
  };
  const change = (v: string): void => {
    put(v);
    if (s.timer) window.clearTimeout(s.timer);
    s.timer = window.setTimeout(() => void save(), AUTOSAVE_DELAY_MS);
  };
  const finish = async (): Promise<void> => {
    if (s.finishing) return;
    s.finishing = true;
    try {
      const at = opts.current;
      if (!(await closeDraft(s, at, save))) return;
      at.onDraftCard?.(null);
      put("");
      setSaving("idle");
      at.onFinished();
      at.onChanged();
    } finally {
      s.finishing = false;
    }
  };
  return { text, saving, locked: !!s.cardId, change, put, finish };
}
