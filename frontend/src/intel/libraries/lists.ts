// The library lists the Intel cell edits as tables: where each lives in the API and its columns.
import type { LibraryRow } from "./data";
import type { Col } from "./ListEditor";

/** One editable library list. */
export interface LibraryList {
  path: string;
  hint: string;
  columns: Col[];
  /** A new row's values. */
  blank: LibraryRow;
  /** Why the rows can't be saved, as a sentence for a toast, or null when they can. */
  problem?: (rows: readonly LibraryRow[]) => string | null;
}

/** The placeholders the coach fills in a bank question from the board (SPEC 5). */
export const PLACEHOLDERS = [
  "host",
  "account",
  "ip",
  "domain",
  "hash",
  "url",
  "process",
  "email",
  "event",
  "time",
  "report",
  "count",
  "data_source",
] as const;

/** The first placeholder in the bank's questions the coach can't fill, as a sentence; null when there is none. */
export function placeholderProblem(rows: readonly LibraryRow[]): string | null {
  const known: readonly string[] = PLACEHOLDERS;
  for (const row of rows)
    for (const m of String(row.question ?? "").matchAll(/\{([^{}\n]+)\}/g))
      if (!known.includes(m[1] ?? ""))
        return `The coach can't fill {${m[1] ?? ""}}. It fills ${PLACEHOLDERS.map((p) => `{${p}}`).join(", ")}`;
  return null;
}

export const QUESTION_BANK: LibraryList = {
  path: "/intel/question-bank",
  hint:
    "The coach picks from these by trigger kind: an observable type (ip (external), ip (internal), domain, hash, process, user, host, url, email, …), a behavior label (behavior: persistence-like…), a hunt step (step: collect, tag, timeline, report, submit), something missing on the board (gap: event without evidence, event without time, event without host or account, host without a role, check not run, no hypothesis, report items open, no management summary), scope, hypothesis-change, ttp-discovery (no TTP report yet), ttp-verify (a report exists), or report. " +
    "A question may name placeholders the coach fills from the board: " +
    "{host}, {account}, {ip}, {domain}, {hash}, {url}, {process}, {email}, {event}, {time}, {report}, {count}, {data_source}. " +
    "A question it can't fill is passed over for the next of its kind, so end each kind with one that needs none.",
  columns: [
    { key: "trigger_kind", label: "Trigger kind", width: 200 },
    { key: "question", label: "Question", wide: true },
    { key: "enabled", label: "On", bool: true },
  ],
  blank: { trigger_kind: "", question: "", enabled: true },
  problem: placeholderProblem,
};

export const DATA_SOURCES: LibraryList = {
  path: "/intel/data-sources",
  hint: "The coach names platforms and data categories exactly as written here and is never more specific than this catalog.",
  columns: [
    { key: "platform", label: "Platform", width: 150 },
    { key: "data_category", label: "Data category", width: 200 },
    { key: "description", label: "Description", wide: true },
    { key: "notes", label: "Notes", width: 200 },
    { key: "enabled", label: "On", bool: true },
  ],
  blank: { platform: "", data_category: "", description: "", notes: "", enabled: true },
};

export const CANNED_QUESTIONS: LibraryList = {
  path: "/intel/canned-questions",
  hint: "Offered in the Intel note and comment composers.",
  columns: [{ key: "text", label: "Question", wide: true }],
  blank: { text: "" },
};
