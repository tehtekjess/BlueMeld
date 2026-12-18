// Live updates: server-sent events, one stream per browser that every tab and hook shares
// (liveHub.ts holds it, liveStream.ts reconnects it, liveElection.ts picks the tab that holds it).
import { useCallback, useEffect, useRef } from "react";
import { useQueryClient, type QueryClient, type QueryKey } from "@tanstack/react-query";
import { LiveHub, type LiveHandler, type LiveMessage } from "./liveHub";

export type { LiveMessage } from "./liveHub";

/** Messages that arrive this close together invalidate the queries once. */
const INVALIDATE_DEBOUNCE_MS = 150;
/** While the stream is down, queries are refetched this often instead. */
const FALLBACK_POLL_MS = 20_000;

/** This tab's live updates. */
const hub = new LiveHub();

/** Subscribe to server-sent events for `topics`. */
export function useLive(topics: (string | null | undefined)[], fn: LiveHandler): void {
  const ref = useRef(fn);
  ref.current = fn;
  const key = topics.filter(Boolean).join(",");
  useEffect(() => {
    if (!key) return;
    return hub.subscribe(key.split(","), (m) => {
      ref.current(m);
    });
  }, [key]);
}

/** Refetches `keys` without cutting off a refetch under way: cut off by every message of a busy stream, a refetch never
 * lands, and the page shows what it had until the stream goes quiet. A refetch already under way may have read before
 * the message, so once it lands the keys are refetched again. */
async function refetchAfter(qc: QueryClient, keys: readonly QueryKey[]): Promise<void> {
  const underWay = keys.some((k) => qc.isFetching({ queryKey: k }) > 0);
  // Refetch errors show where the data is used; invalidating itself does not fail.
  const refetch = () => Promise.all(keys.map((k) => qc.invalidateQueries({ queryKey: k }, { cancelRefetch: false })));
  await refetch();
  if (underWay) await refetch();
}

/** Invalidate query keys when any message arrives on the topics, debounced; also polls as a
 * fallback while the stream is down, and refetches once when it is back after a drop (whatever was
 * published meanwhile never arrives). One refetch runs at a time: messages that arrive while it runs refetch once more
 * after it, so a page keeps up with a stream busier than its refetches are quick. */
export function useLiveInvalidate(
  topics: (string | null | undefined)[],
  keys: QueryKey[],
  opts: { pollMs?: number; filter?: (m: LiveMessage) => boolean } = {},
): void {
  const qc = useQueryClient();
  const timer = useRef<number | null>(null);
  const keysRef = useRef(keys);
  keysRef.current = keys;
  const running = useRef(false);
  /** How many times messages have asked for a refetch. */
  const asked = useRef(0);
  const refresh = useCallback(async () => {
    asked.current += 1;
    if (running.current) return; // the refetch under way sees the count and refetches once more after it
    running.current = true;
    try {
      let answered = 0;
      while (answered < asked.current) {
        answered = asked.current;
        await refetchAfter(qc, keysRef.current);
      }
    } finally {
      running.current = false;
    }
  }, [qc]);
  const invalidate = useCallback(() => {
    if (timer.current) return;
    timer.current = window.setTimeout(() => {
      timer.current = null;
      void refresh();
    }, INVALIDATE_DEBOUNCE_MS);
  }, [refresh]);
  useLive(topics, (m) => {
    if (!opts.filter || opts.filter(m)) invalidate();
  });
  const listening = topics.some(Boolean);
  useEffect(() => {
    if (!listening) return;
    return hub.onResync(invalidate);
  }, [listening, invalidate]);
  useEffect(() => {
    const poll = opts.pollMs ?? FALLBACK_POLL_MS;
    const t = window.setInterval(() => {
      if (!hub.isConnected()) invalidate();
    }, poll);
    return () => window.clearInterval(t);
  }, [opts.pollMs, invalidate]);
}

/** Call `fn` with whether live updates are flowing, now and on every change; returns the unsubscribe. */
export function onLiveStatus(fn: (ok: boolean) => void): () => void {
  return hub.onStatus(fn);
}

/** Signing out: end the live-update stream in every tab of this browser, since the session is gone. */
export function endLiveSession(): void {
  hub.signOut();
}
