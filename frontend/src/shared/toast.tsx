// Toasts: short status messages in the corner, announced to screen readers.
import { useEffect, useState, type ReactElement } from "react";
import { errorText } from "./api";

/** At most this many toasts show at once; a new one pushes out the oldest. */
const MAX_TOASTS = 4;
const TOAST_MS = 3000;
/** Errors stay longer, so there is time to read them. */
const ERROR_TOAST_MS = 6000;

interface Toast {
  id: number;
  text: string;
  error?: boolean;
}
let listeners: ((t: Toast[]) => void)[] = [];
let toasts: Toast[] = [];
let seq = 1;

function emit() {
  for (const l of listeners) l([...toasts]);
}

/** Show `text` for `ms` milliseconds (longer for an error). */
export function toast(text: string, opts: { error?: boolean; ms?: number } = {}): void {
  const t = { id: seq++, text, error: opts.error };
  toasts = [...toasts, t].slice(-MAX_TOASTS);
  emit();
  setTimeout(
    () => {
      toasts = toasts.filter((x) => x.id !== t.id);
      emit();
    },
    opts.ms ?? (opts.error ? ERROR_TOAST_MS : TOAST_MS),
  );
}

/** Show an error as a toast, in the words `errorText` gives it. */
export function toastError(e: unknown): void {
  toast(errorText(e), { error: true });
}

/** Where toasts appear; MeProvider mounts one per page. */
export function ToastHost(): ReactElement {
  const [items, setItems] = useState<Toast[]>([]);
  useEffect(() => {
    listeners.push(setItems);
    return () => {
      listeners = listeners.filter((l) => l !== setItems);
    };
  }, []);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} className={`toast${t.error ? " error" : ""}`}>
          {t.text}
        </div>
      ))}
    </div>
  );
}
