// One guarded submit for a form's button and its keyboard shortcut.
import { useRef, useState } from "react";
import { toastError } from "../toast";

export interface SubmitOptions {
  /** The check that disables the button: while false, `submit` does nothing. True by default. */
  ready?: boolean;
  /** Show a failure; a toast by default. */
  onError?: (e: unknown) => void;
}

export interface Submit<A extends unknown[]> {
  /** Run the action, unless it is already running or the form isn't `ready`. Never rejects. */
  submit: (...args: A) => Promise<void>;
  /** The action is running: give it to the button as `busy`. */
  busy: boolean;
}

/**
 * A submit that can't run twice at once or run when the form isn't ready. The button and its
 * keyboard shortcut (Enter, Ctrl+Enter) both call `submit`, so they share one pending guard and one
 * check: a second press while the first is in flight, or a shortcut on a form the disabled button
 * would refuse, sends nothing. The guard is a ref, so it holds even before React re-renders.
 */
export function useSubmit<A extends unknown[]>(
  action: (...args: A) => Promise<unknown>,
  { ready = true, onError = toastError }: SubmitOptions = {},
): Submit<A> {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const submit = async (...args: A): Promise<void> => {
    if (!ready || running.current) return;
    running.current = true;
    setBusy(true);
    try {
      await action(...args);
    } catch (e) {
      onError(e);
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  return { submit, busy };
}

export interface ExclusiveSubmit<K extends string> {
  /** The action in flight, if any: its button shows `busy={running === key}`, and every button of
   * the group is `disabled={running !== null}`. */
  running: K | null;
  /** Run `action` as `which`, unless one of the group is in flight. Never rejects. */
  run: (which: K, action: () => Promise<unknown>) => Promise<void>;
}

/**
 * Several submits that run one at a time, each with its own spinner: Check and Submit, or Reply and
 * Resolve. Starting one while another is in flight does nothing, so one finishing can't re-enable the
 * other mid-flight.
 */
export function useExclusiveSubmit<K extends string>(options: SubmitOptions = {}): ExclusiveSubmit<K> {
  const [running, setRunning] = useState<K | null>(null);
  const { submit } = useSubmit(async (which: K, action: () => Promise<unknown>) => {
    setRunning(which);
    try {
      await action();
    } finally {
      setRunning(null);
    }
  }, options);
  return { running, run: submit };
}
