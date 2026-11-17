// The event form's draft: what opens the form (a new event, an edit, a suggestion), and the
// request body it saves.
import type { TimelineEvent } from "@shared/types";
import { endpointBody, observableBody, type EndpointValue, type ObservableValue } from "./endpoints";

export interface EventDraft {
  id?: string;
  occurred_at?: string | null;
  precision?: string;
  kind?: string;
  source?: EndpointValue;
  target?: EndpointValue;
  principal?: ObservableValue;
  observables?: NonNullable<ObservableValue>[];
  description_analyst?: string;
  description_management?: string | null;
  evidence_ids?: string[];
  confidence?: string;
  card_id?: string | null;
}

/** Body for POST /investigations/{id}/events and PATCH /events/{id}. */
export interface EventBody {
  occurred_at: string | null;
  precision: string;
  kind: string;
  source: Record<string, string> | null;
  target: Record<string, string> | null;
  principal: Record<string, string | null> | null;
  observables: (Record<string, string | null> | null)[];
  description_analyst: string;
  description_management: string | null;
  evidence_ids: string[];
  confidence: string;
}

function systemValue(s: TimelineEvent["source"]): EndpointValue {
  return s ? { system_id: s.system_id, label: s.label, band: s.band } : null;
}

/** The draft that edits an existing event. */
export function draftFromEvent(e: TimelineEvent): EventDraft {
  return {
    id: e.id,
    occurred_at: e.occurred_at,
    precision: e.precision,
    kind: e.kind,
    source: systemValue(e.source),
    target: systemValue(e.target),
    principal: e.principal
      ? {
          observable_id: e.principal.observable_id,
          type: e.principal.type,
          subtype: e.principal.subtype,
          value: e.principal.value,
        }
      : null,
    observables: e.observables.map((o) => ({
      observable_id: o.observable_id,
      type: o.type,
      subtype: o.subtype,
      value: o.value,
    })),
    description_analyst: e.description_analyst,
    description_management: e.description_management,
    evidence_ids: e.evidence_ids,
    confidence: e.confidence,
  };
}

/** When the event happened: no time (and "unknown" precision) when it is unknown or not given. */
function eventTime(d: EventDraft, unknownTime: boolean): Pick<EventBody, "occurred_at" | "precision"> {
  if (unknownTime || !d.occurred_at) return { occurred_at: null, precision: "unknown" };
  return { occurred_at: d.occurred_at, precision: d.precision || "second" };
}

/** What the event links to: its endpoints, principal, and observables. */
function eventLinks(d: EventDraft): Pick<EventBody, "source" | "target" | "principal" | "observables"> {
  return {
    source: endpointBody(d.source ?? null),
    target: endpointBody(d.target ?? null),
    principal: observableBody(d.principal ?? null),
    observables: (d.observables ?? []).map((o) => observableBody(o)),
  };
}

/** The request body for a draft. With `unknownTime`, the event has no time ("unknown"). */
export function eventBody(d: EventDraft, { unknownTime = false }: { unknownTime?: boolean } = {}): EventBody {
  const time = eventTime(d, unknownTime);
  const links = eventLinks(d);
  return {
    occurred_at: time.occurred_at,
    precision: time.precision,
    kind: d.kind || "other",
    source: links.source,
    target: links.target,
    principal: links.principal,
    observables: links.observables,
    description_analyst: d.description_analyst || "",
    description_management: d.description_management || null,
    evidence_ids: d.evidence_ids ?? [],
    confidence: d.confidence || "medium",
  };
}
