// The time span a search covered, as a form holds it (two `datetime-local` values read as UTC) and as the API
// takes it: Log a check, Add findings, and a query card's search details.
import { fromUtcInput, toLocalInput } from "@shared/format";

/** The time span searched as typed: two `datetime-local` values read as UTC, "" for an end left open. */
export interface SpanInput {
  from: string;
  to: string;
}

export const NO_SPAN: SpanInput = { from: "", to: "" };

/** The span as the API takes it: ISO times in UTC, null for an end left open. */
export function spanBody(s: SpanInput): { span_from: string | null; span_to: string | null } {
  return { span_from: fromUtcInput(s.from), span_to: fromUtcInput(s.to) };
}

/** A stored span (ISO in UTC) as the form shows it. */
export function spanInput(from: string | undefined, to: string | undefined): SpanInput {
  return { from: toLocalInput(from), to: toLocalInput(to) };
}

/** Both ends are given and the end comes first: the server refuses it, so the form says so before. */
export function spanBackwards(s: SpanInput): boolean {
  const { span_from, span_to } = spanBody(s);
  return !!span_from && !!span_to && Date.parse(span_to) < Date.parse(span_from);
}
