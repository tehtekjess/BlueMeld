// Display helpers over the taxonomy (kept apart from classify.ts, which mirrors the Python
// classifier).
import { groupLabel, labelFor, setCustom, taxonomy, typesByKey } from "./classify";

/** Custom type keys start "x_"; the rest of the key is the name ("x_named_pipe"). */
const CUSTOM_PREFIX = "x_";

/** "IP address", "Hash", ... for a type key. A custom type this page hasn't loaded yet (named
 * elsewhere since) reads from its key: x_named_pipe -> "Named pipe". */
export function typeLabel(type: string | null | undefined): string {
  if (!type) return "—";
  const t = typesByKey.get(type);
  if (t) return t.label;
  if (type.startsWith(CUSTOM_PREFIX)) {
    const s = type.slice(CUSTOM_PREFIX.length).replace(/_/g, " ");
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  return type;
}

/** The most specific label: the subtype's ("IPv4", "SHA-256", "DOMAIN\\user") or the type's. */
export function obsLabel(type: string, subtype?: string | null): string {
  return typesByKey.has(type) ? labelFor(type, subtype) : typeLabel(type);
}

/** The name of the type's group ("Address", "Hash"…); "Other" for a type this page doesn't know. */
export function groupOf(type: string): string {
  const g = typesByKey.get(type)?.group;
  return g ? groupLabel[g] || g : "Other";
}

/** Types that can name a system (the "This identifies…" menu entry). */
export function identifiesSystem(type: string): boolean {
  return !!typesByKey.get(type)?.identifies_system;
}

/** One entry of a type list: the type with its group and subtypes. */
export interface TypeOption {
  key: string;
  label: string;
  group: string;
  subtypes: { key: string; label: string }[];
}

export const ALL_TYPES: TypeOption[] = [...typesByKey.values()].map((t) => ({
  key: t.key,
  label: t.label,
  group: t.group,
  subtypes: t.subtypes.map((s) => ({ key: s.key, label: s.label })),
}));

/** Every type, the organization's custom ones included (ALL_TYPES is the built-in list). */
export function allTypes(): (TypeOption & { custom: boolean })[] {
  return taxonomy.types.map((t) => ({
    key: t.key,
    label: t.label,
    group: t.group,
    custom: !!t.custom,
    subtypes: t.subtypes.map((s) => ({ key: s.key, label: s.label })),
  }));
}

/** The organization's custom types that this page knows. */
export function customTypes(): { key: string; label: string }[] {
  return taxonomy.types.filter((t) => t.custom).map((t) => ({ key: t.key, label: t.label }));
}

/** Keep the custom types this page knows in step (from /me, or one just named). */
export function registerCustomTypes(rows: { key: string; label: string }[], replace = true): void {
  setCustom(replace ? rows : [...customTypes().filter((c) => !rows.some((r) => r.key === c.key)), ...rows]);
}
