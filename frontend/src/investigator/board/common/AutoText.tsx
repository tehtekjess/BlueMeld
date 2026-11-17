// A text field that saves itself: the summary, assessment and TTP report fields.
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { latestSaver, type LatestSaver } from "@shared/latestSave";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { cx } from "@shared/ui/cx";
import { useFieldLabelId } from "@shared/ui/Field";
import { toastError } from "@shared/toast";

/** The pause after the last keystroke before the field saves. */
const AUTOSAVE_DELAY_MS = 700;

/** Where the last save stands; "failed" keeps the text, unsaved, until a save succeeds. */
type SaveState = "" | "saving" | "saved" | "failed";

const SAVE_LABEL: Readonly<Record<Exclude<SaveState, "">, string>> = {
  saving: "Saving…",
  saved: "Saved",
  failed: "Not saved",
};

interface Autosave {
  text: string;
  state: SaveState;
  change: (v: string) => void;
  focus: () => void;
  blur: () => void;
}

/** The text of an autosaving field, its save state, and its handlers. Outside updates show while
 * the field is not being edited and holds no unsaved text (a save in flight, or one that failed); a
 * pending save is flushed on blur and on unmount, and a failed one is tried again on blur. Saves go
 * one at a time: one due while another is in flight waits for it, and only the latest text is sent,
 * so an older save can't land after a newer one. */
function useAutosave(
  value: string,
  onSave: (v: string) => Promise<unknown>,
  onSaving: ((p: Promise<void>) => unknown) | undefined,
): Autosave {
  const [text, setText] = useState(value);
  const [focused, setFocused] = useState(false);
  const [state, setState] = useState<SaveState>("");
  const timer = useRef<number | null>(null);
  const latest = useRef(value);
  const saved = useRef(value);
  const failed = useRef(false);
  const saveRef = useRef(onSave);
  saveRef.current = onSave;
  const savingRef = useRef(onSaving);
  savingRef.current = onSaving;

  useEffect(() => {
    if (focused || timer.current !== null || latest.current !== saved.current) return;
    setText(value);
    latest.current = value;
    saved.current = value;
  }, [value, focused]);

  // one save at a time, of the latest text; `attempt` reads everything through refs and never rejects
  const queue = useRef<LatestSaver<string> | null>(null);
  queue.current ??= latestSaver(async (val: string) => {
    if (val === saved.current) {
      if (failed.current) setState(""); // back to the saved text: nothing is unsaved any more
      failed.current = false;
      return;
    }
    setState("saving");
    try {
      await saveRef.current(val);
      saved.current = val;
      failed.current = false;
      setState("saved");
    } catch (e) {
      failed.current = true;
      setState("failed");
      toastError(e);
    }
  });
  const saver = queue.current;
  // `save` and `flush` read everything through refs, so they never change; a save waiting behind one in
  // flight is announced at once, so whoever waits for this field's saves (Submit) waits for it too
  const save = useCallback(
    (val: string) => {
      const run = saver.save(val);
      savingRef.current?.(run);
      return run;
    },
    [saver],
  );
  const flush = useCallback(() => {
    if (timer.current === null) return;
    window.clearTimeout(timer.current);
    timer.current = null;
    void save(latest.current);
  }, [save]);
  useEffect(() => flush, [flush]);

  const change = (val: string): void => {
    setText(val);
    latest.current = val;
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      void save(latest.current);
    }, AUTOSAVE_DELAY_MS);
  };
  const focus = (): void => setFocused(true);
  const blur = (): void => {
    setFocused(false);
    if (timer.current === null && failed.current) void save(latest.current);
    else flush();
  };
  return { text, state, change, focus, blur };
}

export interface AutoTextProps {
  value: string;
  onSave: (v: string) => Promise<unknown>;
  placeholder?: string;
  rows?: number;
  /** One line (an input) instead of a growing textarea. */
  single?: boolean;
  disabled?: boolean;
  mono?: boolean;
  className?: string;
  /** The box's name outside a Field; inside one, the Field's label names it. */
  ariaLabel?: string;
  /** Hears each save as it is asked for (also one that waits for the save in flight), with a promise that
   * settles when that text is saved or has failed: the TTP drawer's Check and Submit wait for them. */
  onSaving?: (p: Promise<void>) => unknown;
}

/** A text field that saves itself after a pause and on blur. Outside updates show while it is
 * not being edited; a pending save is flushed when it unmounts. */
export function AutoText({
  value,
  onSave,
  placeholder,
  rows = 2,
  single,
  disabled,
  mono,
  className,
  ariaLabel,
  onSaving,
}: AutoTextProps): ReactElement {
  const a = useAutosave(value, onSave, onSaving);
  // inside a Field its label names the box; `ariaLabel` names it elsewhere
  const labelledBy = useFieldLabelId();
  const common = {
    value: a.text,
    placeholder,
    disabled,
    "aria-label": labelledBy ? undefined : ariaLabel,
    "aria-labelledby": labelledBy,
    onFocus: a.focus,
    onBlur: a.blur,
  };
  return (
    <div className={cx("autotext", className)}>
      {single ? (
        <input
          className={cx("input", mono && "mono")}
          {...common}
          onChange={(e) => a.change(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        />
      ) : (
        <AutoTextarea
          minRows={rows}
          className={cx(mono && "mono")}
          {...common}
          onChange={(e) => a.change(e.target.value)}
        />
      )}
      {a.state && <span className={cx("save-state", a.state)}>{SAVE_LABEL[a.state]}</span>}
    </div>
  );
}
