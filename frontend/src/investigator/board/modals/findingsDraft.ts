// Add findings: what the form holds, what the review ticks, and the body the save sends; or, when the search
// found nothing, the check it logs instead.
import type { CheckBody, FindingsPreview, FindingsValue, SuggestedEvent } from "@shared/types";
import { SEARCH_SOURCES, sourceNamed } from "../forms/sources";
import { NO_SPAN, spanBackwards, spanBody, type SpanInput } from "../forms/span";

/** What the form holds; kept as typed while the dialog is open, a failed save included. The span and the link
 * describe the search, so they count only with a query (a check keeps its span without one). */
export interface FindingsForm {
  source: string;
  /** The source's name when `source` is Other. */
  otherSource: string;
  query: string;
  span: SpanInput;
  link: string;
  text: string;
  caption: string;
  /** "I found nothing": log a check instead of saving findings. */
  nothingFound: boolean;
  /** What was looked for: the check's text. */
  lookedFor: string;
  dataSource: string;
}

export const EMPTY_FORM: FindingsForm = {
  source: SEARCH_SOURCES[0] ?? "",
  otherSource: "",
  query: "",
  span: NO_SPAN,
  link: "",
  text: "",
  caption: "",
  nothingFound: false,
  lookedFor: "",
  dataSource: "",
};

/** What the review keeps: each value (ticked, flagged as an IOC) by `valueKey`, and each event by place. */
export interface FindingsPicks {
  values: Readonly<Record<string, { on: boolean; ioc: boolean }>>;
  events: readonly boolean[];
}

type Valued = Pick<FindingsValue, "type" | "value">;

/** A value's identity in the review: its type and value. */
export function valueKey(v: Valued): string {
  return `${v.type}\u0000${v.value}`;
}

/** The source as saved: the picked one, or the name typed for Other. */
export function sourceName(f: FindingsForm): string {
  return sourceNamed(f.source, f.otherSource);
}

/** The search was given, so its span and link count. */
function hasQuery(f: FindingsForm): boolean {
  return !!f.query.trim();
}

/** Whether the form can be reviewed: some text, a source, and a span that doesn't run backwards. */
export function formReady(f: FindingsForm): boolean {
  return !!f.text.trim() && !!sourceName(f) && !(hasQuery(f) && spanBackwards(f.span));
}

/** Whether "I found nothing" can be logged: what was looked for, where, and a span that doesn't run backwards. */
export function nothingReady(f: FindingsForm): boolean {
  return !!f.lookedFor.trim() && !!sourceName(f) && !spanBackwards(f.span);
}

/** The check "I found nothing" logs: the body of `POST /investigations/{id}/checks`. */
export function nothingFoundBody(f: FindingsForm): CheckBody {
  return {
    what: f.lookedFor.trim(),
    platform: sourceName(f),
    query: f.query,
    ...spanBody(f.span),
    data_source: f.dataSource.trim(),
    outcome: "nothing_found",
    reason: null,
    reason_text: "",
  };
}

/** The review's first ticks: every value but the common ones, none flagged; every event. */
export function initialPicks(p: FindingsPreview): FindingsPicks {
  return {
    values: Object.fromEntries(p.observables.map((v) => [valueKey(v), { on: !v.common, ioc: false }])),
    events: p.events.map(() => true),
  };
}

/** The values ticked in the review. */
export function chosenValues(p: FindingsPreview, picks: FindingsPicks): FindingsValue[] {
  return p.observables.filter((v) => picks.values[valueKey(v)]?.on);
}

/** The events ticked in the review. */
export function chosenEvents(p: FindingsPreview, picks: FindingsPicks): SuggestedEvent[] {
  return p.events.filter((_, i) => picks.events[i]);
}

/** The body of `POST /investigations/{id}/findings`. */
export interface FindingsBody {
  source: string;
  query: string | null;
  /** The search's span and link, sent with a query only. */
  span_from: string | null;
  span_to: string | null;
  link: string;
  text: string;
  caption: string;
  observables: { type: string; subtype: string | null; value: string; ioc: boolean }[];
  events: Omit<SuggestedEvent, "line_start">[];
}

/** An event as saved: an unticked value is neither its principal nor among its observables (the
 * server would tag it); its source and target stay, since the event needs them. */
function eventBody(e: SuggestedEvent, kept: ReadonlySet<string>): Omit<SuggestedEvent, "line_start"> {
  return {
    occurred_at: e.occurred_at,
    precision: e.precision,
    kind: e.kind,
    source: e.source,
    target: e.target,
    principal: e.principal && kept.has(valueKey(e.principal)) ? e.principal : null,
    observables: e.observables.filter((o) => kept.has(valueKey(o))),
    description_analyst: e.description_analyst,
  };
}

/** What the save sends: the form, the caption shown (the guessed one when none was typed), and the
 * ticked values and events. */
export function findingsBody(f: FindingsForm, p: FindingsPreview, picks: FindingsPicks): FindingsBody {
  const values = chosenValues(p, picks);
  const kept = new Set(values.map(valueKey));
  const search = hasQuery(f)
    ? { ...spanBody(f.span), link: f.link.trim() }
    : { span_from: null, span_to: null, link: "" };
  return {
    source: sourceName(f),
    query: f.query.trim() || null,
    ...search,
    text: f.text,
    caption: f.caption.trim() || p.caption,
    observables: values.map((v) => ({
      type: v.type,
      subtype: v.subtype,
      value: v.value,
      ioc: picks.values[valueKey(v)]?.ioc ?? false,
    })),
    events: chosenEvents(p, picks).map((e) => eventBody(e, kept)),
  };
}
