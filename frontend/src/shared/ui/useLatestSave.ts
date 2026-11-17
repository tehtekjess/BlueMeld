// Hooks for controls that save on change: one save at a time per control, the last choice winning
// (shared/latestSave.ts), and the choice shown until its save settles.
import { useRef, useState } from "react";
import { latestSaver, type LatestSaver } from "../latestSave";
import { toastError } from "../toast";

/**
 * A saver for one field that keeps across renders and always sends with the latest `send`. A save
 * started while one is in flight waits for it, and only the latest waiting value is sent.
 */
export function useLatestSaver<T>(send: (value: T) => Promise<unknown>): LatestSaver<T> {
  const sendRef = useRef(send);
  sendRef.current = send;
  const saver = useRef<LatestSaver<T> | null>(null);
  saver.current ??= latestSaver((value: T) => sendRef.current(value));
  return saver.current;
}

export interface LatestChoice<T> {
  /** What the control shows: the latest choice while its save is under way, else `value`. */
  value: T;
  /** Choose `v`: shown at once, saved after any save in flight. */
  choose: (v: T) => void;
}

/**
 * A choice saved on change (a select, a switch, a segmented control) whose saves can't land out of
 * order: they go one at a time and the last choice wins. The control shows the latest choice until
 * the saves settle, then `value` again (the saved value, once the caller has reloaded it). A failed
 * save is toasted, unless `send` shows its own errors and never rejects.
 */
export function useLatestChoice<T>(value: T, send: (v: T) => Promise<unknown>): LatestChoice<T> {
  const saver = useLatestSaver(send);
  const [pending, setPending] = useState<{ v: T } | null>(null);
  const choose = (v: T): void => {
    setPending({ v });
    saver
      .save(v)
      .catch(toastError)
      .finally(() => {
        if (!saver.busy()) setPending(null);
      });
  };
  return { value: pending ? pending.v : value, choose };
}
