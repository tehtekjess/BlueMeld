// Selection classifier: a port of backend/bluemeld/observables/taxonomy.py.
// Both run the golden vectors in classifier_vectors.json (vitest here, pytest there).
import taxonomyJson from "./taxonomy.json";
import { isValidIp, normalizeByRule } from "./normalize";
import { cleanSelection, firstWord, keywordToken, shape, withPythonSpaces } from "./selection";

export interface PatternDef {
  re: string;
  score: number;
  require?: string[];
  bonus?: Record<string, number>;
  penalty?: Record<string, number>;
}
export interface SubtypeDef {
  key: string;
  label: string;
  patterns: PatternDef[];
  keywords?: string[];
  stix?: { sco: string; path: string } | null;
  misp?: string | null;
}
export interface TypeDef {
  key: string;
  label: string;
  group: string;
  normalize: string;
  identifies_system: boolean;
  ioc_candidate: boolean | "external";
  storable?: boolean;
  custom?: boolean;
  subtypes: SubtypeDef[];
}
export interface Taxonomy {
  version: number;
  keyword_boost: number;
  known_boost: number;
  recent_boost_per_use: number;
  recent_boost_max: number;
  groups: { key: string; label: string }[];
  types: TypeDef[];
  public_tlds: string[];
  internal_tlds: string[];
  file_exts: string[];
  process_exts: string[];
  command_heads: string[];
}

export const taxonomy = taxonomyJson as unknown as Taxonomy;

export interface Candidate {
  type: string;
  subtype: string;
  group: string;
  score: number;
  value: string;
  label: string;
}

export type Known = Record<string, string[]>; // lowercased value -> ["type.subtype" | "type"]
export type Recent = Record<string, Record<string, number>>; // shape -> {"type.subtype": uses}

interface CompiledPattern {
  rx: RegExp;
  p: PatternDef;
}

const compiled: { t: TypeDef; st: SubtypeDef; pats: CompiledPattern[] }[] = [];
for (const t of taxonomy.types) {
  for (const st of t.subtypes) {
    // "u": a pattern's lengths count characters, as Python's do, not UTF-16 units.
    const pats = st.patterns.map((p) => ({ rx: new RegExp(`^(?:${withPythonSpaces(p.re)})$`, "u"), p }));
    compiled.push({ t, st, pats });
  }
}

const sets = {
  public_tlds: new Set(taxonomy.public_tlds),
  internal_tlds: new Set(taxonomy.internal_tlds),
  file_exts: new Set(taxonomy.file_exts),
  process_exts: new Set(taxonomy.process_exts),
  command_heads: new Set(taxonomy.command_heads),
};

/** Every type this page knows, built-in and custom, by key. */
export const typesByKey = new Map<string, TypeDef>(taxonomy.types.map((t) => [t.key, t]));
export const groupLabel: Record<string, string> = Object.fromEntries(taxonomy.groups.map((g) => [g.key, g.label]));

// ---- custom types (named while tagging; the organization's list arrives with /me) ---------

/** The definition of a custom type: one "custom" subtype, no patterns, in the Other group. */
export function customDef(key: string, label: string): TypeDef {
  const sub: SubtypeDef = { key: "custom", label, patterns: [], stix: null, misp: "other" };
  return {
    key,
    label,
    group: "other",
    normalize: "trim",
    identifies_system: false,
    ioc_candidate: false,
    custom: true,
    subtypes: [sub],
  };
}

/** Replace the custom types with `rows`; a row never shadows a built-in type. */
export function setCustom(rows: { key: string; label: string }[]): void {
  for (let i = taxonomy.types.length - 1; i >= 0; i--) {
    const t = taxonomy.types[i];
    if (t?.custom) {
      taxonomy.types.splice(i, 1);
      typesByKey.delete(t.key);
    }
  }
  for (const r of rows) {
    if (typesByKey.has(r.key)) continue;
    const t = customDef(r.key, r.label);
    taxonomy.types.push(t);
    typesByKey.set(t.key, t);
  }
}

export function subtypeDef(type: string, subtype: string | null | undefined): SubtypeDef | undefined {
  return typesByKey.get(type)?.subtypes.find((s) => s.key === subtype);
}

/** The subtype's label, else the type's, else the key itself. */
export function labelFor(type: string, subtype?: string | null): string {
  return subtypeDef(type, subtype)?.label ?? typesByKey.get(type)?.label ?? type;
}

/** Whether observables of this type are kept (some types are only recognized, never stored). */
export function storable(type: string): boolean {
  const t = typesByKey.get(type);
  return !!t && t.storable !== false;
}

// ---- text helpers (selection.ts reads the selection itself) -----------------------------

function lastLabel(v: string): string {
  const x = v.toLowerCase().replace(/\.+$/, "");
  return x.includes(".") ? x.slice(x.lastIndexOf(".") + 1) : "";
}

// ---- the organization's internal DNS suffixes (they arrive with /me) ----------------------

let internalDomains: readonly string[] = [];

/** The organization's internal DNS suffixes (SPEC 3.11): a name under one is its machine. */
export function setInternalDomains(domains: readonly string[]): void {
  internalDomains = domains.map((d) => d.toLowerCase());
}

/** Whether a dotted name is the organization's own: under an internal TLD, or under one of its internal
 * DNS suffixes (not the suffix itself). The same rule as `is_internal_name` in taxonomy.py. */
export function isInternalName(v: string): boolean {
  if (sets.internal_tlds.has(lastLabel(v))) return true;
  const name = v.toLowerCase().replace(/\.+$/, "");
  return internalDomains.some((d) => name.endsWith(`.${d}`));
}

/** A file's extension in lower case, found after lower-casing, which can change a name's length ("İ"). */
function ext(v: string): string {
  const base = (v.split(/[\\/]/).at(-1) ?? "").toLowerCase();
  const dot = base.lastIndexOf(".");
  return dot >= 0 ? base.slice(dot + 1) : "";
}

const NOT_PREFIX = "not_";
const EXE_SUFFIX = ".exe";

/** Whether the first word of a command line names a known program ("cmd", "C:\Windows\powershell.exe"). */
function hasCommandHead(v: string): boolean {
  const segs = firstWord(v).split(/[\\/]/);
  let head = (segs[segs.length - 1] ?? "").toLowerCase();
  if (head.endsWith(EXE_SUFFIX)) head = head.slice(0, -EXE_SUFFIX.length);
  return sets.command_heads.has(head);
}

/** The predicates patterns can require, or score with; `not_<name>` negates one. */
const PREDICATES = new Map<string, (v: string) => boolean>([
  ["public_tld", (v) => sets.public_tlds.has(lastLabel(v))],
  ["internal_tld", isInternalName],
  ["file_ext", (v) => sets.file_exts.has(ext(v))],
  ["process_ext", (v) => sets.process_exts.has(ext(v))],
  ["command_head", hasCommandHead],
  ["has_digit", (v) => /[0-9]/.test(v)],
]);

function predicate(name: string, v: string): boolean {
  if (name.startsWith(NOT_PREFIX)) return !predicate(name.slice(NOT_PREFIX.length), v);
  const test = PREDICATES.get(name);
  if (!test) throw new Error(`unknown predicate ${name}`);
  return test(v);
}

function keywordHit(token: string, keywords: string[]): boolean {
  if (!token) return false;
  return keywords.some(
    (kw) => token === kw || token.endsWith("." + kw) || token.endsWith("_" + kw) || token.endsWith("-" + kw),
  );
}

/** `record[key]` when the record holds that key itself: never a property every object has ("constructor"). */
function own<T>(record: Readonly<Record<string, T>> | undefined, key: string): T | undefined {
  return record && Object.hasOwn(record, key) ? record[key] : undefined;
}

/** The workspace's known values as the classifier reads them: lowercased value -> "type.subtype" | "type". */
export function knownIndex(items: readonly (readonly [string, string | null, string])[]): Known {
  // No prototype, so a value such as "__proto__" is a key like any other.
  const known = Object.create(null) as Known;
  for (const [t, st, v] of items) {
    const key = v.toLowerCase();
    known[key] = [...(own(known, key) ?? []), st ? `${t}.${st}` : t];
  }
  return known;
}

// ---- normalization ----------------------------------------------------------------------

/** A value in its type's canonical form, as the backend stores it. */
export function normalize(type: string, value: string): string {
  return normalizeByRule(typesByKey.get(type)?.normalize ?? "trim", cleanSelection(value));
}

/** The `normalize` rules that also limit the values a type takes: the test, and what such a value is. */
const VALUE_RULES = new Map<string, { valid: (v: string) => boolean; what: string }>([
  ["ip", { valid: isValidIp, what: "an IPv4 or IPv6 address, or a CIDR range" }],
]);

/**
 * Why a value, as selected or typed, can't be of this type, in the words of the backend's 422; null when it
 * can. It is checked once cleaned and before it is normalized. Only IPs are limited; other types take any
 * text. The same rule as `invalid_value` in backend/bluemeld/observables/validation.py: check it before
 * sending a value, so the person sees why at once.
 */
export function invalidValue(type: string, value: string): string | null {
  const rule = VALUE_RULES.get(typesByKey.get(type)?.normalize ?? "");
  const v = cleanSelection(value);
  return !rule || rule.valid(v) ? null : `${v} is not ${rule.what}`;
}

// ---- the classifier ---------------------------------------------------------------------

export interface ClassifyContext {
  before?: string;
  header?: string;
  known?: Known;
  recent?: Recent;
  onlyType?: string;
}

/** What the context says about a selection, beyond its text. */
interface Signals {
  token: string;
  htoken: string;
  knownFor: string[];
  recentFor: Record<string, number>;
}

function scorePattern(p: PatternDef, s: string): number {
  let score = p.score;
  for (const [pred, pts] of Object.entries(p.bonus ?? {})) if (predicate(pred, s)) score += pts;
  for (const [pred, pts] of Object.entries(p.penalty ?? {})) if (predicate(pred, s)) score -= pts;
  return score;
}

/** The best score among the patterns that match `s` and whose requirements hold; 0 when none does. */
function bestPatternScore(pats: CompiledPattern[], s: string): number {
  let best = 0;
  for (const { rx, p } of pats) {
    if (!rx.test(s) || (p.require ?? []).some((r) => !predicate(r, s))) continue;
    best = Math.max(best, scorePattern(p, s));
  }
  return best;
}

/** `score` plus the boosts for a keyword before the selection, a known value, and recent choices. */
function boosted(score: number, t: TypeDef, st: SubtypeDef, signals: Signals): number {
  let best = score;
  const key = `${t.key}.${st.key}`;
  const keywords = st.keywords ?? [];
  if (keywordHit(signals.token, keywords) || keywordHit(signals.htoken, keywords)) best += taxonomy.keyword_boost;
  if (signals.knownFor.includes(key) || signals.knownFor.includes(t.key)) best += taxonomy.known_boost;
  const uses = own(signals.recentFor, key) ?? 0;
  if (uses) best += Math.min(taxonomy.recent_boost_max, taxonomy.recent_boost_per_use * uses);
  return best;
}

/** The subtypes a selection could be, best first, each with the value normalized for its type. */
export function classify(selection: string, ctx: ClassifyContext = {}): Candidate[] {
  const s = cleanSelection(selection);
  if (!s) return [];
  const signals: Signals = {
    token: keywordToken(ctx.before ?? ""),
    htoken: ctx.header ? keywordToken(ctx.header) : "",
    knownFor: own(ctx.known, s.toLowerCase()) ?? [],
    recentFor: own(ctx.recent, shape(s)) ?? {},
  };
  const out: { candidate: Candidate; order: number }[] = [];
  compiled.forEach(({ t, st, pats }, order) => {
    if (ctx.onlyType && t.key !== ctx.onlyType) return;
    const best = bestPatternScore(pats, s);
    if (best <= 0) return;
    const candidate = {
      type: t.key,
      subtype: st.key,
      group: t.group,
      score: boosted(best, t, st, signals),
      value: normalize(t.key, s),
      label: st.label,
    };
    out.push({ candidate, order });
  });
  out.sort((a, b) => b.candidate.score - a.candidate.score || a.order - b.order);
  return out.map((x) => x.candidate);
}

export interface MenuGroup {
  key: string;
  label: string;
  best: number;
  items: { type: string; subtype: string; label: string; score: number; value: string }[];
}

function groupIn(groups: Map<string, MenuGroup>, key: string): MenuGroup {
  const g = groups.get(key);
  if (!g) throw new Error(`unknown observable group ${key}`);
  return g;
}

/** The tag menu: groups ordered by their best candidate, subtypes by score; groups with no
 * match follow with every subtype at score 0 so any type can still be chosen. */
export function menu(selection: string, ctx: ClassifyContext = {}): MenuGroup[] {
  const cands = classify(selection, ctx);
  const s = cleanSelection(selection);
  const groups = new Map<string, MenuGroup>();
  for (const g of taxonomy.groups) groups.set(g.key, { key: g.key, label: g.label, best: 0, items: [] });
  for (const c of cands) {
    const g = groupIn(groups, c.group);
    g.items.push({ type: c.type, subtype: c.subtype, label: c.label, score: c.score, value: c.value });
    g.best = Math.max(g.best, c.score);
  }
  for (const t of taxonomy.types) {
    const g = groupIn(groups, t.group);
    for (const st of t.subtypes) {
      if (!g.items.some((i) => i.type === t.key && i.subtype === st.key)) {
        g.items.push({ type: t.key, subtype: st.key, label: st.label, score: 0, value: normalize(t.key, s) });
      }
    }
  }
  return [...groups.values()].sort(
    (a, b) =>
      b.best - a.best ||
      taxonomy.groups.findIndex((g) => g.key === a.key) - taxonomy.groups.findIndex((g) => g.key === b.key),
  );
}

// ---- per-person recent choices (browser storage; a convenience, never required) -----------

const RECENT_KEY = "bluemeld.tag.recent";
/** A remembered choice counts at most this many uses. */
const MAX_RECENT_USES = 10;

/** This browser's recent type choices, by shape; empty when storage is unavailable. */
export function loadRecent(): Recent {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    return raw ? (JSON.parse(raw) as Recent) : {};
  } catch {
    return {};
  }
}

/** Remember that `selection` was tagged as type.subtype, so values of its shape rank it higher next time. */
export function rememberChoice(selection: string, type: string, subtype: string): void {
  try {
    const r = loadRecent();
    const sh = shape(cleanSelection(selection));
    const bucket = (r[sh] = r[sh] ?? {});
    const key = `${type}.${subtype}`;
    bucket[key] = Math.min(MAX_RECENT_USES, (bucket[key] ?? 0) + 1);
    localStorage.setItem(RECENT_KEY, JSON.stringify(r));
  } catch {
    /* storage unavailable: the classifier still works without history */
  }
}
