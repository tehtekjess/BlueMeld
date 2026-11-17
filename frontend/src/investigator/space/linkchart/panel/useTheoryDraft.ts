import { useRef, useState } from "react";
import { api } from "@shared/api";
import { toastError } from "@shared/toast";
import { useLatestSaver } from "@shared/ui/useLatestSave";
import type { Campaign } from "@shared/types";

/** Our theory (the one the team writes) is saved this long after the last keystroke. */
const THEORY_AUTOSAVE_MS = 800;

/** Where our theory's autosave is; "failed" until a later save works (the text stays). */
export type TheorySaveState = "idle" | "saving" | "saved" | "failed";

/** Our theory being edited, and its autosave. */
export interface TheoryDraft {
  text: string;
  saved: TheorySaveState;
  /** Takes a keystroke's text and saves it once typing pauses. */
  onText: (v: string) => void;
}

/**
 * Our theory's text, saved 800 ms after typing stops, one save at a time: a save due while
 * another is in flight waits for it, and only the latest text is sent. It starts from the campaign's
 * text when the panel opens, and again when the theory's mode changes (after "Use as our theory" the
 * server has copied the draft into it); give the component a `key` of the campaign's id to start
 * again for another campaign.
 */
export function useTheoryDraft(c: Campaign): TheoryDraft {
  const [text, setText] = useState(c.theory_text);
  const [saved, setSaved] = useState<TheorySaveState>("idle");
  const [mode, setMode] = useState(c.theory_mode);
  if (mode !== c.theory_mode) {
    setMode(c.theory_mode);
    setText(c.theory_text);
  }
  const timer = useRef<number | null>(null);
  const saver = useLatestSaver((v: string) => api.patch(`/campaigns/${c.id}`, { theory_text: v }));
  const save = (v: string): void => {
    saver.save(v).then(
      () => {
        if (!saver.busy()) setSaved("saved"); // a later save is still under way: still "saving"
      },
      (e: unknown) => {
        if (!saver.busy()) setSaved("failed");
        toastError(e);
      },
    );
  };
  const onText = (v: string): void => {
    setText(v);
    setSaved("saving");
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => save(v), THEORY_AUTOSAVE_MS);
  };
  return { text, saved, onText };
}
