// Editing a card in place: autosaving, while a lock shows the others who is editing it.
import { useEffect, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import { api } from "@shared/api";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Button } from "@shared/ui/Button";
import { useLatestSaver } from "@shared/ui/useLatestSave";
import { useSubmit } from "@shared/ui/useSubmit";
import { toastError } from "@shared/toast";
import type { Card } from "@shared/types";
import { LOCK_RENEW_MS } from "../constants";

/** The pause after the last keystroke before the card saves. */
const SAVE_DELAY_MS = 500;

/** Holds the card's edit lock while mounted: takes it, renews it, and releases it on unmount.
 * When the lock can't be taken, the error shows and the editor closes (`onLost`). */
function useCardLock(cardId: string, onLost: () => void): void {
  const lost = useRef(onLost);
  lost.current = onLost;
  useEffect(() => {
    api.post(`/cards/${cardId}/lock`).catch((e: unknown) => {
      toastError(e);
      lost.current();
    });
    const renew = window.setInterval(() => {
      // a failed renewal is retried by the next one
      api.post(`/cards/${cardId}/lock`).catch(() => undefined);
    }, LOCK_RENEW_MS);
    return () => {
      window.clearInterval(renew);
      // an unreleased lock lapses on its own
      api.del(`/cards/${cardId}/lock`).catch(() => undefined);
    };
  }, [cardId]);
}

/** Escape, or Ctrl+Enter, finishes the edit. */
function isFinishKey(e: KeyboardEvent): boolean {
  return e.key === "Escape" || (e.key === "Enter" && (e.ctrlKey || e.metaKey));
}

/** Edit a card in place. Done, Escape and Ctrl+Enter save and close it, once; when that save fails,
 * the editor stays open with the text. Saves go one at a time: one due while another is in flight waits
 * for it, and only the latest text is sent, so an autosave can't land after the finishing save. */
export function CardEditor({ card, onDone }: { card: Card; onDone: () => void }): ReactElement {
  const [v, setV] = useState(card.body);
  const timer = useRef<number | null>(null);
  useCardLock(card.id, onDone);
  const saver = useLatestSaver((body: string) => api.patch(`/cards/${card.id}`, { body }));
  /** Save the text; false (after saying why) when it failed. */
  const save = async (body: string): Promise<boolean> => {
    try {
      await saver.save(body);
      return true;
    } catch (e) {
      toastError(e);
      return false;
    }
  };
  const { submit: finish, busy } = useSubmit(async () => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    if (await save(v)) onDone();
  });
  return (
    <div className="col" style={{ gap: 6 }} onClick={(e) => e.stopPropagation()}>
      <AutoTextarea
        autoFocus
        className={card.kind === "excerpt" || card.kind === "query" ? "mono" : ""}
        value={v}
        minRows={2}
        onChange={(e) => {
          const val = e.target.value;
          setV(val);
          if (timer.current) window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => void save(val), SAVE_DELAY_MS);
        }}
        onKeyDown={(e) => {
          if (!isFinishKey(e)) return;
          e.stopPropagation();
          void finish();
        }}
      />
      <div className="row">
        <span className="muted tiny">
          Autosaves. Others see your name on this card while you edit. Manual tags stay attached to their text.
        </span>
        <span className="spacer" />
        <Button size="sm" variant="primary" busy={busy} onClick={() => void finish()}>
          Done
        </Button>
      </div>
    </div>
  );
}
