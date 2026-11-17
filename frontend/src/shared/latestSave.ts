// Saves of one field, one at a time, the last value winning. Two requests in flight at once can reach
// the server in either order, so an older value could land last and overwrite a newer one. A saver
// sends a value only once the save before it has settled, and of the values that arrive meanwhile it
// sends only the latest.

/** One field's saves, in order. */
export interface LatestSaver<T> {
  /**
   * Save `value`: at once when nothing is in flight; otherwise after the save in flight settles,
   * replacing any value still waiting. Settles with the save that carries `value`, or with the save
   * of the later value that replaced it.
   */
  save: (value: T) => Promise<void>;
  /** A save is in flight or waiting. */
  busy: () => boolean;
}

/** A value waiting for the save in flight, and how its callers hear how its save went. */
interface Waiting<T> {
  value: T;
  /** What its callers wait for. */
  done: Promise<void>;
  /** Settle `done` as `run` settles. */
  follow: (run: Promise<void>) => void;
}

function waitingFor<T>(value: T): Waiting<T> {
  let follow: (run: Promise<void>) => void = () => undefined;
  const done = new Promise<void>((resolve) => {
    follow = resolve; // resolving with a promise adopts its outcome, failure included
  });
  return { value, done, follow };
}

/** A `LatestSaver` that saves with `send`. */
export function latestSaver<T>(send: (value: T) => Promise<unknown>): LatestSaver<T> {
  let inFlight = false;
  let next: Waiting<T> | null = null;

  const start = (value: T): Promise<void> => {
    inFlight = true;
    // an async wrapper, so a send that throws at once fails like one that rejects
    const run = (async (): Promise<void> => {
      await send(value);
    })();
    // the waiting value starts before this save's callers hear how it went
    void run.then(drain, drain);
    return run;
  };

  function drain(): void {
    inFlight = false;
    const w = next;
    if (!w) return;
    next = null;
    w.follow(start(w.value));
  }

  return {
    save: (value) => {
      if (!inFlight) return start(value);
      if (next) next.value = value;
      else next = waitingFor(value);
      return next.done;
    },
    busy: () => inFlight || next !== null,
  };
}
