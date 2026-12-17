// What the stream's cards refer to, by id: systems, events, TTP reports, and other cards.
import { useMemo } from "react";
import { namedPattern, type CoachLinks, type CoachRef } from "@shared/board/coachLinks";
import type { Card, Evidence, InvestigationObservable, System, TimelineEvent, TTPReportRow } from "@shared/types";
import type { QueryLike } from "@shared/ui/QueryState";
import { useEvents, useEvidence, useObservables, useSystems, useTTPReports } from "../../data";

export interface StreamLookups {
  systems: Map<string, System>;
  events: Map<string, TimelineEvent>;
  ttps: Map<string, TTPReportRow>;
  cards: Map<string, Card>;
  /** The ids of the values tagged on the board; undefined until they load. */
  values: ReadonlySet<string> | undefined;
  /** The board's TTP reports as loaded: a report missing from `ttps` may only not have loaded yet. */
  ttpReports: QueryLike<TTPReportRow[]>;
  /** What a coach answer may open on the board, but how (the board's `reveal`). */
  coach: Omit<CoachLinks, "open">;
}

/** What the board has loaded that a coach answer may name. */
export interface CoachKnown {
  cards: readonly Card[];
  events?: readonly TimelineEvent[];
  evidence?: readonly Evidence[];
  values?: readonly InvestigationObservable[];
  reports?: readonly TTPReportRow[];
}

/** The board's cards, events and evidence by id. An evidence item opens the card it came from; one that came from
 * no card (an upload) opens in the Evidence tab. */
function coachIds({
  cards,
  events = [],
  evidence = [],
}: Pick<CoachKnown, "cards" | "events" | "evidence">): Pick<CoachLinks, "ids" | "evidenceCards"> {
  const evidenceCards = new Map([
    ...evidence.flatMap((e) => (e.card_id ? [[e.id, e.card_id] as const] : [])),
    ...cards.flatMap((c) => (c.evidence ? [[c.evidence.id, c.id] as const] : [])),
  ]);
  const ids = new Set([
    ...cards.map((c) => c.id),
    ...events.map((e) => e.id),
    ...evidence.map((e) => e.id),
    ...evidenceCards.keys(),
  ]);
  return { ids, evidenceCards };
}

/** The board's values (lower-cased) and its TTP reports' keys, and the pattern that finds them in text. */
function coachNames({
  values = [],
  reports = [],
}: Pick<CoachKnown, "values" | "reports">): Pick<CoachLinks, "named" | "pattern"> {
  const named = new Map<string, CoachRef>([
    ...values.map((o) => [o.value.toLowerCase(), { kind: "observable", id: o.id }] as const),
    ...reports.map((r) => [r.key.toLowerCase(), { kind: "ttp", id: r.id }] as const),
  ]);
  return { named, pattern: namedPattern(named.keys()) };
}

/** What a coach answer may open: the board's cards, events and evidence by id, its values and TTP reports by name. */
export function coachKnown(known: CoachKnown): Omit<CoachLinks, "open"> {
  return { ...coachIds(known), ...coachNames(known) };
}

function byId<T extends { id: string }>(items: readonly T[] | undefined): Map<string, T> {
  return new Map((items ?? []).map((x) => [x.id, x]));
}

/** The workspace's systems and the board's events, TTP reports and cards, by id. */
export function useStreamLookups({
  wsId,
  invId,
  cards,
}: {
  wsId: string;
  invId: string;
  cards: Card[];
}): StreamLookups {
  const systemsQ = useSystems(wsId);
  const eventsQ = useEvents(invId);
  const ttpsQ = useTTPReports(invId);
  const valuesQ = useObservables(invId);
  const evidenceQ = useEvidence(invId);
  const systems = useMemo(() => byId(systemsQ.data), [systemsQ.data]);
  const events = useMemo(() => byId(eventsQ.data), [eventsQ.data]);
  const ttps = useMemo(() => byId(ttpsQ.data), [ttpsQ.data]);
  const cardMap = useMemo(() => byId(cards), [cards]);
  const values = useMemo(() => valuesQ.data && new Set(valuesQ.data.map((o) => o.id)), [valuesQ.data]);
  // The pattern holds every name on the board, so it is built only when the values or the reports change, not on
  // every card posted.
  const names = useMemo(() => coachNames({ values: valuesQ.data, reports: ttpsQ.data }), [valuesQ.data, ttpsQ.data]);
  const ids = useMemo(
    () => coachIds({ cards, events: eventsQ.data, evidence: evidenceQ.data }),
    [cards, eventsQ.data, evidenceQ.data],
  );
  const coach = useMemo(() => ({ ...ids, ...names }), [ids, names]);
  return { systems, events, ttps, cards: cardMap, values, ttpReports: ttpsQ, coach };
}
