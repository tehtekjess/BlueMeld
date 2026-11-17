// Pure helpers for the ATT&CK pages: the matrix columns and counts, the report filter in the URL,
// and how a TTP template field reads in the "what a report needs" checklist.
import { EVIDENCE_TYPE_LABEL } from "@shared/format";
import { typeLabel } from "@shared/observables/labels";
import type { FieldKind, InvestigationRef, Technique, TemplateField } from "@shared/types";

/** GET /tactics. */
export interface Tactic {
  id: string;
  shortname: string;
  name: string;
  description: string;
}

/** GET /techniques/{id}?workspace_id= */
export interface TechniqueDetail extends Technique {
  description: string;
  detection: string;
  url: string | null;
  subtechniques: { attack_id: string; name: string }[];
  own_investigations: (InvestigationRef & { status: string })[];
}

/** One matrix column: a tactic and the techniques shown under it. */
export interface MatrixColumn {
  tactic: Tactic;
  items: Technique[];
}

/** Reports that count toward a technique's row: its own, plus those on its sub-techniques. */
export function reportCount(t: Technique): number {
  return (t.own_count ?? 0) + (t.sub_count ?? 0);
}

/** The count badge's title: how many reports, and how many of them are on sub-techniques. */
export function countTitle(t: Technique): string {
  const n = reportCount(t);
  const head = `${n} TTP report${n === 1 ? "" : "s"}`;
  if (!t.sub_count) return head;
  return t.own_count
    ? `${head}: ${t.own_count} on ${t.attack_id}, ${t.sub_count} on its sub-techniques`
    : `${head} on its sub-techniques`;
}

/** The matrix: each tactic with the techniques that match the search. Sub-techniques show when
 * asked for, when searching, or when the team has a report on exactly them. */
export function matrixColumns(
  tactics: Tactic[],
  techniques: Technique[],
  { query, showSubs }: { query: string; showSubs: boolean },
): MatrixColumn[] {
  const s = query.trim().toLowerCase();
  const matches = (t: Technique) => !s || t.attack_id.toLowerCase().includes(s) || t.name.toLowerCase().includes(s);
  const list = techniques.filter((t) => (showSubs || !t.is_subtechnique || s || t.own_count) && matches(t));
  return tactics.map((ta) => ({ tactic: ta, items: list.filter((t) => t.tactics.includes(ta.shortname)) }));
}

/** The `?campaign=` / `?actor=` filter as the select's value: "campaign:<id>", "actor:<id>" or "". */
export function filterValue(campaign: string, actor: string): string {
  if (campaign) return `campaign:${campaign}`;
  if (actor) return `actor:${actor}`;
  return "";
}

/** The search parameters for a filter value from the select. */
export function filterParams(value: string): Record<string, string> {
  const [kind, id = ""] = value.split(":");
  if (kind === "campaign") return { campaign: id };
  if (kind === "actor") return { actor: id };
  return {};
}

const ROLE_LABEL: Record<string, string> = {
  source: "where it came from",
  target: "where it landed",
  affected: "also affected",
};

const atLeast = (min: number | undefined): string => ((min ?? 0) > 1 ? `, at least ${min}` : "");

const FIELD_DESCRIPTION: Readonly<Partial<Record<FieldKind, (f: TemplateField) => string>>> = {
  observable: (f) =>
    `${(f.types ?? []).map(typeLabel).join(" or ") || "Observable"}${f.multiple ? ", one or more" : ""}${f.ioc ? " · usually an IOC" : ""}`,
  system: (f) => `System${f.role ? `: ${ROLE_LABEL[f.role] || f.role}` : ""}`,
  evidence: (f) => {
    const types = f.types ?? [];
    const kinds = types.length ? `: ${types.map((x) => EVIDENCE_TYPE_LABEL[x] || x).join(" or ")}` : "";
    return `Evidence${kinds}${atLeast(f.min)}`;
  },
  event: (f) => `Events${atLeast(f.min)}`,
  support: (f) => `Events or evidence${f.min ? `, at least ${f.min}` : ""}`,
  enum: (f) => `One of: ${(f.options ?? []).join(", ")}`,
  number: (f) => `Number${f.unit ? ` (${f.unit})` : ""}`,
};

/** What a template field asks for, in a few words ("Evidence: EDR telemetry, at least 2"). */
export function describeField(f: TemplateField): string {
  const describe = FIELD_DESCRIPTION[f.kind];
  return describe ? describe(f) : "Text";
}

/** A line of the required-fields checklist: one field, or a one-of group of alternatives. */
export interface RequiredLine {
  field: TemplateField;
  /** The group's fields when the template accepts any one of several; null for a single field. */
  alternatives: TemplateField[] | null;
}

/** Required fields in template order, each one-of group (`required_group`) folded into the place
 * of its first field. */
export function requiredLines(required: TemplateField[]): RequiredLine[] {
  const groups = groupsOf(required);
  const seen = new Set<string>();
  const lines: RequiredLine[] = [];
  for (const f of required) {
    const group = f.required_group;
    if (!group) {
      lines.push({ field: f, alternatives: null });
      continue;
    }
    if (seen.has(group)) continue;
    seen.add(group);
    const alts = groups.get(group) ?? [];
    lines.push({ field: f, alternatives: alts.length > 1 ? alts : null });
  }
  return lines;
}

/** The fields of each one-of group, in template order. */
function groupsOf(fields: TemplateField[]): Map<string, TemplateField[]> {
  const groups = new Map<string, TemplateField[]>();
  for (const f of fields)
    if (f.required_group) groups.set(f.required_group, [...(groups.get(f.required_group) ?? []), f]);
  return groups;
}
