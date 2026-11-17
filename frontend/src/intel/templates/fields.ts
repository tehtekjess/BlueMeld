// TTP template levels: the base template every report starts from, and per-technique overrides.
// A technique resolves base -> parent technique -> sub-technique; each level merges onto the
// inherited field by key, a null attribute drops the inherited value, and {key, remove: true}
// drops the inherited field. This mirrors backend ttp/templates.py for the live preview.
import type { TemplateField } from "@shared/types";

/** Every attribute a level can set on a field (all but its key). */
type AttrValues = Omit<TemplateField, "key">;
export type AttrKey = keyof AttrValues;
/** The value of one attribute, whichever it is. */
export type AttrValue = NonNullable<AttrValues[AttrKey]>;

/** A field as stored at one level: partial, with null meaning "drop the inherited value". */
export type RawField = { key: string; remove?: boolean } & { [K in AttrKey]?: AttrValues[K] | null };

/** A field with the levels above it applied: what the form shows. A new field may have no kind yet. */
export type MergedField = { key: string; remove?: boolean } & Partial<AttrValues>;

/** GET /ttp-templates: one level as stored. */
export interface TemplateRow {
  attack_id: string | null;
  name: string;
  fields: RawField[];
  updated_at: string | null;
}

/** The id the editor uses for a level: the ATT&CK id, or "base". */
export const levelId = (attackId: string | null): string => attackId || "base";

/** A deep copy through JSON, as the server would send it back. */
export function clone<T>(x: T): T {
  return JSON.parse(JSON.stringify(x)) as T;
}

/** The field's attributes as entries, in their stored order. */
function entriesOf(f: RawField | MergedField): [string, unknown][] {
  return Object.entries(f);
}

/** One field after this level's attributes are applied to the inherited one. */
export function applyLevel(inherited: MergedField | undefined, f: RawField): MergedField {
  const base = entriesOf(inherited ? clone(inherited) : { key: f.key });
  const own = entriesOf(f);
  const dropped = new Set(own.filter(([, v]) => v === null).map(([a]) => a));
  const set = own.filter(([, v]) => v !== null && v !== undefined);
  // Later entries overwrite earlier ones in place, so inherited attributes keep their position.
  const merged = Object.fromEntries([...base.filter(([a]) => !dropped.has(a)), ...set]) as MergedField;
  // Only a system field carries a role, level by level, as on the server: the inherited form comes resolved,
  // with default roles filled in, and one must not outlive an override that changes the field's kind.
  if (merged.kind !== "system") delete merged.role;
  return merged;
}

const trimItem = (x: unknown): unknown => (typeof x === "string" ? x.trim() : x);

/** Drop empty strings and blank list entries before saving (they would override with nothing). */
export function cleanField(f: RawField): RawField {
  const kept = entriesOf(f)
    .filter(([a, v]) => a !== "key" && v !== "")
    .map(([a, v]): [string, unknown] => [a, Array.isArray(v) ? v.map(trimItem).filter((x) => x !== "") : v]);
  return Object.fromEntries([["key", f.key.trim()], ...kept]) as RawField;
}

/** The level a technique inherits from: its parent technique, null for the base, undefined for the base itself. */
export function parentOf(attackId: string | null): string | null | undefined {
  if (!attackId) return undefined; // the base has no parent
  return attackId.includes(".") ? attackId.split(".")[0] : null;
}

const SYSTEM_ROLES = ["source", "target", "affected"] as const;
type SystemRole = (typeof SYSTEM_ROLES)[number];
const isSystemRole = (k: string): k is SystemRole => SYSTEM_ROLES.some((r) => r === k);

/** A label made from a key, as the server makes it: underscores as spaces, the first character (a whole code
 * point) in upper case, the rest as typed ("dst_IP" is "Dst IP"). */
function labelFromKey(key: string): string {
  const [first = "", ...rest] = key.replace(/_/g, " ");
  return first.toUpperCase() + rest.join("");
}

/** The defaults the server fills in on a resolved field. */
function withDefaults(f: MergedField, key: string): MergedField {
  f.label ??= labelFromKey(key);
  f.requirement ??= "recommended";
  if (f.kind === "system") f.role ??= isSystemRole(key) ? key : "affected";
  return f;
}

/** Client-side mirror of templates.resolve for one more level (live preview of unsaved edits). */
export function mergeLevel(inherited: MergedField[], level: RawField[]): MergedField[] {
  const merged = new Map<string, MergedField>(inherited.map((f) => [f.key, clone(f)]));
  for (const f of level) {
    if (!f.key) continue;
    if (f.remove) {
      merged.delete(f.key);
      continue;
    }
    merged.set(f.key, applyLevel(merged.get(f.key), f));
  }
  const order: string[] = [];
  for (const f of [...level, ...inherited]) if (merged.has(f.key) && !order.includes(f.key)) order.push(f.key);
  return order.flatMap((k) => {
    const f = merged.get(k);
    return f ? [withDefaults(f, k)] : [];
  });
}

interface ProblemInput {
  fields: RawField[];
  /** The level merged onto what it inherits. */
  preview: MergedField[];
  isBase: boolean;
  /** Whether the inherited template is known (always, for the base). */
  inheritedLoaded: boolean;
}

/** Missing and duplicate keys at this level. */
function keyProblems(fields: RawField[]): string[] {
  const problems: string[] = [];
  const keys = fields.map((f) => f.key.trim());
  if (keys.some((k) => !k)) problems.push("Every field needs a key.");
  const dup = keys.find((k, i) => k && keys.indexOf(k) !== i);
  if (dup) problems.push(`Duplicate field ${dup}.`);
  return problems;
}

/** Resolved fields with no kind, or a choice without options. */
function kindProblems(preview: MergedField[]): string[] {
  const noOptions = preview
    .filter((f) => f.kind === "enum" && !(f.options ?? []).length)
    .map((f) => `${f.label}: a choice field needs options.`);
  const noKind = preview.filter((f) => !f.kind).map((f) => `${f.label}: pick a kind.`);
  return [...noOptions, ...noKind];
}

/** Why an override can't be saved while what it inherits is unknown: its kinds can't be checked. */
export const INHERITED_NOT_LOADED = "The inherited fields have not loaded yet; save once they have.";

/** Why the level can't be saved yet, as sentences; empty when it can. */
export function templateProblems({ fields, preview, isBase, inheritedLoaded }: ProblemInput): string[] {
  const problems = [...keyProblems(fields), ...(inheritedLoaded ? kindProblems(preview) : [INHERITED_NOT_LOADED])];
  if (isBase && !fields.some((f) => f.kind === "support"))
    problems.push('The base template needs an "events or evidence" (support) field.');
  return problems;
}
