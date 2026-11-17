// Values the board's pickers produce: an event endpoint or TTP system, and an observable, each
// either an existing record or a typed value the server resolves.
import { classify } from "@shared/observables/classify";
import type { Band } from "@shared/types";

/** An event endpoint or TTP system: an existing system, or a typed identifier the server
 * resolves to a system (creating it when new). */
export type EndpointValue =
  { system_id: string; label: string; band: Band } | { type: string; value: string; raw?: string } | null;

/** An observable: one of the board's, or a typed value the server adds. */
export type ObservableValue =
  | { observable_id: string; type: string; subtype: string | null; value: string }
  | { type: string; subtype: string | null; value: string; raw?: string; observable_id?: undefined }
  | null;

/** A guess at a typed value's type. `raw` keeps the text as typed. */
export interface TypeGuess {
  type: string;
  subtype: string | null;
  value: string;
  raw: string;
}

/** Typed systems (TTP system fields, remediation targets): anything that identifies a system. */
export const ENDPOINT_TYPES: readonly string[] = ["ip", "host", "domain", "url", "mac"];
/** An event's source or target, typed: the server's list (a MAC address is not an event
 * endpoint; pick the system it identifies instead). */
export const EVENT_ENDPOINT_TYPES: readonly string[] = ["ip", "host", "domain", "url"];

/** The request body for an endpoint: the system's id, or the typed identifier. */
export function endpointBody(v: EndpointValue): Record<string, string> | null {
  if (!v) return null;
  return "system_id" in v ? { system_id: v.system_id } : { type: v.type, value: v.value };
}

/** The request body for an observable: the observable's id, or the typed value. */
export function observableBody(v: ObservableValue): Record<string, string | null> | null {
  if (!v) return null;
  return v.observable_id ? { observable_id: v.observable_id } : { type: v.type, subtype: v.subtype, value: v.value };
}

/** Best guess at an identifier's type for a typed endpoint. */
export function guessEndpoint(text: string, types: readonly string[] = ENDPOINT_TYPES): TypeGuess | null {
  return guessTypes(text, types)[0] ?? null;
}

/** The type a value falls back to when the classifier matches none of `types`: a host name when
 * that is allowed, else the first allowed type. */
function fallbackType(types: readonly string[] | undefined): string | undefined {
  return types?.includes("host") ? "host" : types?.[0];
}

/** The classifier's guesses for `s`, one per type (best first, at most `n`), of the allowed types. */
function classifiedGuesses(s: string, types: readonly string[] | undefined, n: number): TypeGuess[] {
  const out: TypeGuess[] = [];
  for (const c of classify(s)) {
    const allowed = !types || types.includes(c.type);
    if (allowed && !out.some((o) => o.type === c.type))
      out.push({ type: c.type, subtype: c.subtype, value: c.value, raw: s });
    if (out.length >= n) break;
  }
  return out;
}

/** The best guesses at a typed value's type, one per type (best first, at most `n`). With
 * `types`, only those types; when nothing matches, the first allowed type. Each keeps the text
 * as typed (`raw`), so changing its type later normalizes from that, not from the guess. */
export function guessTypes(text: string, types?: readonly string[], n = 3): TypeGuess[] {
  const s = text.trim();
  if (!s) return [];
  const out = classifiedGuesses(s, types, n);
  const fallback = fallbackType(types);
  if (!out.length && fallback !== undefined) out.push({ type: fallback, subtype: null, value: s, raw: s });
  return out;
}
