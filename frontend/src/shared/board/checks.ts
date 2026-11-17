// Checks and a search's details as the board shows them: a check's details read from its card, what came of
// it, and the time span and link a check or a query records.
import { fmtUtc } from "../format";
import type { Card, CheckMeta, CheckOutcome, CheckReason } from "../types";
import { metaString } from "./cardMeta";

/** Each outcome as the board names it. */
export const OUTCOME_LABEL: Readonly<Record<CheckOutcome, string>> = {
  nothing_found: "Nothing found",
  could_not_check: "Couldn't check",
};

/** Each reason a check couldn't be run, as the board names it. */
export const REASON_LABEL: Readonly<Record<CheckReason, string>> = {
  no_data: "No data",
  no_telemetry: "No telemetry",
  no_access: "No access",
  other: "Other",
};

/** A link the board opens: an http or https address (the server stores no other). */
const OPENABLE = /^https?:\/\//i;

type Meta = Readonly<Record<string, unknown>>;

function isOutcome(v: unknown): v is CheckOutcome {
  return typeof v === "string" && Object.keys(OUTCOME_LABEL).includes(v);
}

function isReason(v: unknown): v is CheckReason {
  return typeof v === "string" && Object.keys(REASON_LABEL).includes(v);
}

function text(meta: Meta, key: string): string {
  return metaString(meta, key) ?? "";
}

function time(meta: Meta, key: string): string | null {
  return metaString(meta, key) || null;
}

/** A check card's details; undefined for any other card, or a check without an outcome. */
export function checkMeta(card: Pick<Card, "kind" | "meta">): CheckMeta | undefined {
  const m = card.meta;
  if (card.kind !== "check" || !isOutcome(m.outcome)) return undefined;
  return {
    platform: text(m, "platform"),
    query: text(m, "query"),
    span_from: time(m, "span_from"),
    span_to: time(m, "span_to"),
    data_source: text(m, "data_source"),
    outcome: m.outcome,
    reason: isReason(m.reason) ? m.reason : null,
    reason_text: text(m, "reason_text"),
  };
}

/** The checks among the cards, with their details, in the cards' order. */
export function checksOf(cards: readonly Card[]): { card: Card; check: CheckMeta }[] {
  return cards.flatMap((card) => {
    const check = checkMeta(card);
    return check ? [{ card, check }] : [];
  });
}

/** What came of a check, as its badge says: "Nothing found", "Couldn't check: no telemetry", or "Couldn't
 * check" for another reason (whose words show beside it). */
export function outcomeText(check: CheckMeta): string {
  const outcome = OUTCOME_LABEL[check.outcome];
  if (check.outcome === "nothing_found" || !check.reason || check.reason === "other") return outcome;
  return `${outcome}: ${REASON_LABEL[check.reason].toLowerCase()}`;
}

/** The time span searched, to the minute in UTC: "2026-10-01 10:00Z to 2026-10-02 06:30Z", "from …" or
 * "until …"; "" for none. */
export function spanText(from: string | null | undefined, to: string | null | undefined): string {
  if (from && to) return `${fmtUtc(from, "minute")} to ${fmtUtc(to, "minute")}`;
  if (from) return `from ${fmtUtc(from, "minute")}`;
  return to ? `until ${fmtUtc(to, "minute")}` : "";
}

/** Where a check looked: its data source and the time span, "proxy logs · 2026-10-01 10:00Z to …"; with the
 * platform first when `platform` is set (a list, where no kind tag names it). */
export function checkWhere(check: CheckMeta, o: { platform?: boolean } = {}): string {
  const parts = [o.platform ? check.platform : "", check.data_source, spanText(check.span_from, check.span_to)];
  return parts.filter(Boolean).join(" · ");
}

/** A query card's search details: the span it searched ("" for none) and the link to the search, when there is
 * one the board opens. */
export function searchOf(meta: Meta): { span: string; link: string | undefined } {
  const link = metaString(meta, "link");
  return {
    span: spanText(metaString(meta, "span_from"), metaString(meta, "span_to")),
    link: link && OPENABLE.test(link) ? link : undefined,
  };
}
