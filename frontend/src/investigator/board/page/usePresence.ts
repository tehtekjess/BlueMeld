// Who is on the board, and which card each of them is editing.
import { useEffect, useState } from "react";
import { api } from "@shared/api";
import { useLive } from "@shared/live";

/** How often this page tells the server it is still here. */
const HEARTBEAT_MS = 12_000;

/** One person on the board; `card_id` is the card they are editing, if any. */
export interface PresenceEntry {
  user_id: string;
  name: string;
  card_id: string | null;
}

function isPresenceEntry(v: unknown): v is PresenceEntry {
  if (typeof v !== "object" || v === null) return false;
  const p = v as Record<string, unknown>;
  return (
    typeof p.user_id === "string" && typeof p.name === "string" && (typeof p.card_id === "string" || p.card_id === null)
  );
}

/** The people in a live "presence" message. */
function peopleOf(v: unknown): PresenceEntry[] {
  return Array.isArray(v) ? v.filter(isPresenceEntry) : [];
}

/** The people on the board. Sends a heartbeat (with the card this user is drafting) now and every
 * few seconds, and follows the live presence messages in between. A page that only shows the board's details beside it
 * (`beat` false) sends none, so it never says this user drafts nothing while the board says they do. */
export function usePresence(invId: string, draftCardId: string | null, beat = true): PresenceEntry[] {
  const [people, setPeople] = useState<PresenceEntry[]>([]);
  useLive([`inv:${invId}`], (m) => {
    if (m.type === "presence") setPeople(peopleOf(m.people));
  });
  useEffect(() => {
    if (!beat) return undefined;
    let alive = true;
    const heartbeat = (): void => {
      api
        .post<PresenceEntry[]>(`/investigations/${invId}/presence`, { card_id: draftCardId })
        .then((p) => {
          if (alive) setPeople(p);
        })
        // a missed heartbeat only delays the avatars; the next one retries
        .catch(() => undefined);
    };
    heartbeat();
    const timer = window.setInterval(heartbeat, HEARTBEAT_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [invId, draftCardId, beat]);
  return people;
}

/** The people editing each card, by card id. */
export function presenceByCard(people: readonly PresenceEntry[]): Map<string, PresenceEntry[]> {
  const m = new Map<string, PresenceEntry[]>();
  for (const p of people) {
    if (!p.card_id) continue;
    const list = m.get(p.card_id) ?? [];
    list.push(p);
    m.set(p.card_id, list);
  }
  return m;
}
