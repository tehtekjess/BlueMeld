// Reading a card's `meta`: free-form JSON whose fields depend on the card's kind (a query's
// platform, a system card's type, a coach draft's target, a Management suggestion).
import type { Suggestion } from "../types";

type Meta = Readonly<Record<string, unknown>>;

/** A text field of `meta`; undefined when it is missing or not text. */
export function metaString(meta: Meta, key: string): string | undefined {
  const v = meta[key];
  return typeof v === "string" ? v : undefined;
}

/** A number field of `meta`; undefined when it is missing or not a number. */
export function metaNumber(meta: Meta, key: string): number | undefined {
  const v = meta[key];
  return typeof v === "number" ? v : undefined;
}

/** A list-of-text field of `meta` (its text items); empty when it is missing or not a list. */
export function metaStrings(meta: Meta, key: string): string[] {
  const v = meta[key];
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

function isSuggestion(v: unknown): v is Suggestion {
  if (typeof v !== "object" || v === null) return false;
  const s = v as Record<string, unknown>;
  return typeof s.type === "string" && typeof s.status === "string" && typeof s.value === "string";
}

/** The Management suggestion a comment card carries, if any. */
export function metaSuggestion(meta: Meta): Suggestion | undefined {
  const v = meta.suggestion;
  return isSuggestion(v) ? v : undefined;
}
