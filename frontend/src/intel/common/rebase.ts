// Taking a reload into a form that may hold unsaved edits.

/** Whether two field values are the same: equal, or equal as JSON (lists and records). */
function sameValue(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/**
 * The form after the server copy it was loaded from (`base`) reloads as `next`: each field edited since
 * `base` keeps the user's value, and every other field takes the fresh value, so a save never sends a stale
 * value back over someone else's change.
 */
export function rebase<T extends object>(form: T, base: T, next: T): T {
  const merged = { ...next };
  for (const k of Object.keys(next) as (keyof T)[]) if (!sameValue(form[k], base[k])) merged[k] = form[k];
  return merged;
}
