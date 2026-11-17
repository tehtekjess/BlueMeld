// Live updates: server-sent events, one stream per browser that every tab and hook shares
// (liveHub.ts holds it, liveStream.ts reconnects it, liveElection.ts picks the tab that holds it).
import { useCallback, useEffect, useRef } from "react";
import { useQueryClient, type QueryKey } from "@tanstack/react-query";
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

/** Invalidate query keys when any message arrives on the topics, debounced; also polls as a
 * fallback while the stream is down, and refetches once when it is back after a drop (whatever was
 * published meanwhile never arrives). */
export function useLiveInvalidate(
  topics: (string | null | undefined)[],
  keys: QueryKey[],
  opts: { pollMs?: number; filter?: (m: LiveMessage) => boolean } = {},
): void {
  const qc = useQueryClient();
  const timer = useRef<number | null>(null);
  const keysRef = useRef(keys);
  keysRef.current = keys;
  const invalidate = useCallback(() => {
    if (timer.current) return;
    timer.current = window.setTimeout(() => {
      timer.current = null;
      // Refetch errors show where the data is used; invalidating itself does not fail.
      for (const k of keysRef.current) void qc.invalidateQueries({ queryKey: k });
    }, INVALIDATE_DEBOUNCE_MS);
  }, [qc]);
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
