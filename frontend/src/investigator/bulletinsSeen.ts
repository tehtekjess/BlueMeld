// Which bulletins this browser has seen, per workspace (`bluemeld.seen.<ws>`): the Bulletins page marks
// them, and the navigation badge counts the rest, at once (and in other tabs, through storage events).
import { useSyncExternalStore } from "react";

const listeners = new Set<() => void>();

function storageKey(wsId: string): string {
  return `bluemeld.seen.${wsId}`;
}

/** The stored list as written (a JSON array of ids), or null when there is none or storage is blocked. */
function readSeen(wsId: string): string | null {
  try {
    return localStorage.getItem(storageKey(wsId));
  } catch {
    return null; // storage blocked: nothing was seen in this browser
  }
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  window.addEventListener("storage", onChange);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onChange);
  };
}

/** Remember that this browser has seen the bulletins `ids` of workspace `wsId`. */
export function markBulletinsSeen(wsId: string, ids: readonly string[]): void {
  try {
    localStorage.setItem(storageKey(wsId), JSON.stringify(ids));
  } catch {
    /* storage blocked: the badge keeps counting them, which is all a convenience can do */
  }
  listeners.forEach((l) => l());
}

/** How many of `bulletins` this browser has not seen; it changes as soon as the page marks them seen. */
export function useUnseenCount(wsId: string, bulletins: readonly { id: string }[] | undefined): number {
  const stored = useSyncExternalStore(subscribe, () => readSeen(wsId));
  return unseenCount(stored, bulletins);
}

/** Bulletins not in the stored list; none when the stored list can't be read. */
function unseenCount(stored: string | null, bulletins: readonly { id: string }[] | undefined): number {
  try {
    const seenIds: unknown = JSON.parse(stored || "[]");
    if (!Array.isArray(seenIds)) return 0;
    const seen = new Set<unknown>(seenIds);
    return (bulletins ?? []).filter((b) => !seen.has(b.id)).length;
  } catch {
    return 0; // not JSON: count nothing rather than everything
  }
}
