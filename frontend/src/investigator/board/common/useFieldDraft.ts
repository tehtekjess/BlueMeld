// The text of a field that saves on blur, kept apart from the stored value while someone edits it.
import { useEffect, useRef, useState } from "react";

export interface FieldDraft {
  text: string;
  /** The user's typing. */
  setText: (v: string) => void;
  /** Give these to the field: while it has the focus and holds typing, a new stored value waits. */
  onFocus: () => void;
  onBlur: () => void;
}

/**
 * The field's text. It follows `value` (the stored one, after this field's save or someone else's) when the
 * value changes, unless the field has the focus and the user has typed in it since: a refresh never
 * overwrites what is being typed. After a save that failed the value doesn't change, so the typed text stays
 * to try again.
 */
export function useFieldDraft(value: string): FieldDraft {
  const [text, setTyped] = useState(value);
  const focused = useRef(false);
  const typed = useRef(false); // the text is the user's, not the stored value
  useEffect(() => {
    if (focused.current && typed.current) return;
    setTyped(value);
    typed.current = false;
  }, [value]);
  return {
    text,
    setText: (v) => {
      typed.current = true;
      setTyped(v);
    },
    onFocus: () => {
      focused.current = true;
    },
    onBlur: () => {
      focused.current = false;
    },
  };
}
