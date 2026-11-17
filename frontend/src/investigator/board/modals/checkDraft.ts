// Log a check: what the form holds, whether it can be sent, and the body it sends.
import type { CheckBody, CheckOutcome, CheckReason } from "@shared/types";
import { SEARCH_SOURCES, sourceNamed } from "../forms/sources";
import { NO_SPAN, spanBackwards, spanBody, type SpanInput } from "../forms/span";

/** What the Log a check form holds. The reason and its words count only for a check that couldn't be run: the
 * form shows them only then, so nothing it hides is sent. */
export interface CheckForm {
  what: string;
  /** Where the check looked: one of the search sources. */
  platform: string;
  /** The platform's name when `platform` is Other. */
  otherPlatform: string;
  query: string;
  span: SpanInput;
  dataSource: string;
  outcome: CheckOutcome;
  reason: CheckReason;
  /** Words for the reason: required for Other, optional for any other. */
  reasonText: string;
}

/** An empty form, on the first search source. */
export function emptyCheck(): CheckForm {
  return {
    what: "",
    platform: SEARCH_SOURCES[0] ?? "",
    otherPlatform: "",
    query: "",
    span: NO_SPAN,
    dataSource: "",
    outcome: "nothing_found",
    reason: "no_data",
    reasonText: "",
  };
}

/** Where the check looked, as saved: the source picked, or the name typed for Other. */
export function checkPlatform(f: CheckForm): string {
  return sourceNamed(f.platform, f.otherPlatform);
}

/** Whether the check can be logged: what was checked and where, words for the reason "other", and a span that
 * doesn't run backwards. */
export function checkReady(f: CheckForm): boolean {
  const reasonOk = f.outcome === "nothing_found" || f.reason !== "other" || !!f.reasonText.trim();
  return !!f.what.trim() && !!checkPlatform(f) && reasonOk && !spanBackwards(f.span);
}

/** The body of `POST /investigations/{id}/checks`: a reason, and its words, only for a check that couldn't be run. */
export function checkBody(f: CheckForm): CheckBody {
  const couldNot = f.outcome === "could_not_check";
  return {
    what: f.what.trim(),
    platform: checkPlatform(f),
    query: f.query,
    ...spanBody(f.span),
    data_source: f.dataSource.trim(),
    outcome: f.outcome,
    reason: couldNot ? f.reason : null,
    reason_text: couldNot ? f.reasonText.trim() : "",
  };
}
