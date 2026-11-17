// Filtering the investigation list: by status (the board's own, or its TTP reports'), text,
// technique, and when it was opened.

import type { Investigation } from "@shared/types";

export type StatusFilter = "" | "draft" | "open" | "under_review" | "returned" | "closed";

export const STATUS_FILTERS: readonly { value: StatusFilter; label: string; title?: string }[] = [
  { value: "", label: "All" },
  { value: "draft", label: "Draft" },
  { value: "open", label: "Open" },
  { value: "under_review", label: "Under review" }, // its tooltip names the organization's labels
  { value: "returned", label: "Returned", title: "Has a TTP report sent back to the team" },
  { value: "closed", label: "Closed" },
];

/** The list's filters, as typed. */
export interface ListFilterValues {
  status: StatusFilter;
  text: string;
  technique: string;
  /** Opened on or after this date (YYYY-MM-DD); empty for any. */
  from: string;
  /** Opened on or before this date (YYYY-MM-DD); empty for any. */
  to: string;
}

/** Status filters: draft / open / closed are the investigation's own; under review and returned
 * come from its TTP reports (same rule as the list route's `status` parameter). */
export function matchesStatus(i: Investigation, s: StatusFilter): boolean {
  if (!s) return true;
  if (s === "under_review") return (i.ttp_counts?.under_review ?? 0) > 0;
  if (s === "returned") return (i.ttp_counts?.returned ?? 0) > 0;
  return i.raw_status === s;
}

/** The ATT&CK techniques an investigation's TTP reports name. */
export function techniquesOf(i: Investigation): string[] {
  return i.ttp_counts?.techniques ?? i.techniques ?? [];
}

function techniqueMatch(list: string[], q: string): boolean {
  const t = q.trim().toUpperCase();
  return !t || list.some((x) => x.toUpperCase().startsWith(t));
}

function textMatch(i: Investigation, text: string): boolean {
  const t = text.toLowerCase();
  return (
    i.title.toLowerCase().includes(t) ||
    (i.hypothesis || "").toLowerCase().includes(t) ||
    (i.summary || "").toLowerCase().includes(t) ||
    String(i.number) === t.replace("#", "")
  );
}

/** The investigations that pass every filter that is filled in. */
export function filterInvestigations(rows: readonly Investigation[], f: ListFilterValues): Investigation[] {
  let r = rows.filter((i) => matchesStatus(i, f.status));
  if (f.text) r = r.filter((i) => textMatch(i, f.text));
  if (f.technique) r = r.filter((i) => techniqueMatch(techniquesOf(i), f.technique));
  if (f.from) r = r.filter((i) => i.opened_at >= f.from);
  if (f.to) r = r.filter((i) => i.opened_at <= `${f.to}T23:59:59Z`);
  return r;
}

/** How many investigations each status filter would show (All is not counted). */
export function statusCounts(rows: readonly Investigation[]): Partial<Record<StatusFilter, number>> {
  const c: Partial<Record<StatusFilter, number>> = {};
  for (const i of rows)
    for (const f of STATUS_FILTERS) if (f.value && matchesStatus(i, f.value)) c[f.value] = (c[f.value] ?? 0) + 1;
  return c;
}
