// Hop breadcrumbs: the boards this browser tab hopped through, so Alt+← can go back.
import type { OtherBoard } from "../ctx";

/** A board hopped from: where to come back to, and `to`, the board the hop led to (the crumb shows there). */
export interface HopEntry extends OtherBoard {
  ws: string;
  to: string;
}

const HOPS_KEY = "bluemeld.hops";
/** The breadcrumbs kept: older hops fall off. */
const MAX_HOPS = 20;

function isHopEntry(v: unknown): v is HopEntry {
  if (typeof v !== "object" || v === null) return false;
  const h = v as Record<string, unknown>;
  return (
    typeof h.id === "string" &&
    typeof h.ws === "string" &&
    typeof h.number === "number" &&
    typeof h.title === "string" &&
    typeof h.to === "string"
  );
}

/** The breadcrumbs, oldest first (per browser tab: session storage). */
export function loadHops(): HopEntry[] {
  try {
    const v: unknown = JSON.parse(sessionStorage.getItem(HOPS_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter(isHopEntry) : [];
  } catch {
    return [];
  }
}

/** Store the breadcrumbs (the last few only). */
export function saveHops(h: HopEntry[]): void {
  try {
    sessionStorage.setItem(HOPS_KEY, JSON.stringify(h.slice(-MAX_HOPS)));
  } catch {
    /* a convenience only */
  }
}
