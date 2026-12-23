// "Make events": one suggested event per timestamped line of a card.
import { useState, type ReactElement } from "react";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { CalendarPlus, Check } from "lucide-react";
import { api } from "@shared/api";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { Modal } from "@shared/ui/Modal";
import { queryFailed } from "@shared/ui/QueryState";
import { useSubmit } from "@shared/ui/useSubmit";
import { EVENT_KIND_LABEL, fmtUtc } from "@shared/format";
import type { EndpointValue } from "../forms/endpoints";
import type { EventDraft } from "../forms/eventDraft";

/** One timestamped line of the card, read as an event. */
interface Suggestion {
  occurred_at: string;
  precision: string;
  kind: string;
  source: { type: string; value: string } | null;
  target: { type: string; value: string } | null;
  principal: { type: string; subtype: string | null; value: string } | null;
  description_analyst: string;
  observables: { type: string; subtype: string | null; value: string }[];
  line_start: number;
  already_added: boolean;
  card_id: string | null;
}

function typedEndpoint(v: { type: string; value: string } | null): EndpointValue {
  return v ? { type: v.type, value: v.value } : null;
}

/** The event form's draft for a suggestion ("Edit first"). */
function suggestionDraft(s: Suggestion, cardId: string): EventDraft {
  return {
    occurred_at: s.occurred_at,
    precision: s.precision,
    kind: s.kind,
    source: typedEndpoint(s.source),
    target: typedEndpoint(s.target),
    principal: s.principal ? { ...s.principal } : null,
    observables: s.observables.map((o) => ({ ...o })),
    description_analyst: s.description_analyst,
    card_id: cardId,
  };
}

interface SuggestionRowProps {
  s: Suggestion;
  done: boolean;
  onEdit: () => void;
  /** Add the line as an event; the row's button stays busy until it is done, so it adds once. */
  onAdd: () => Promise<void>;
}

function SuggestionRow({ s, done, onEdit, onAdd }: SuggestionRowProps): ReactElement {
  const add = useSubmit(onAdd);
  return (
    <li className={done ? "done" : ""}>
      <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
        <span className={`ekind ekind-${s.kind}`}>{EVENT_KIND_LABEL[s.kind] || s.kind}</span>
        <span className="mono small">{fmtUtc(s.occurred_at, s.precision)}</span>
        {s.source && (
          <span className="node-pill band-grey" title={s.source.value}>
            {s.source.value}
          </span>
        )}
        {(s.source ?? s.target) && <span className="muted">→</span>}
        {s.target && (
          <span className="node-pill band-grey" title={s.target.value}>
            {s.target.value}
          </span>
        )}
        {s.principal && <span className="muted small mono">as {s.principal.value}</span>}
        <span className="spacer" />
        {done ? (
          <span className="badge badge-ok">
            <Check size={11} /> added
          </span>
        ) : (
          <>
            <Button size="sm" onClick={onEdit}>
              Edit first
            </Button>
            <Button
              size="sm"
              variant="primary"
              icon={<CalendarPlus size={13} />}
              busy={add.busy}
              onClick={() => void add.submit()}
            >
              Add event
            </Button>
          </>
        )}
      </div>
      <div className="mono small sugg-line">{s.description_analyst}</div>
    </li>
  );
}

interface SuggestionListProps {
  q: UseQueryResult<Suggestion[]>;
  added: Set<number>;
  onEdit: (s: Suggestion) => void;
  onAdd: (s: Suggestion, i: number) => Promise<void>;
}

/** The suggestions, or why there are none (loading, failed, no timestamps). */
function SuggestionList({ q, added, onEdit, onAdd }: SuggestionListProps): ReactElement {
  if (queryFailed(q))
    return <LoadError error={q.error} onRetry={() => q.refetch()} title="Could not read this card's timestamps" />;
  // only an answer read since the dialog opened: an older one would offer lines added since as new
  if (!q.isFetchedAfterMount) return <Loading />;
  if (!q.data?.length) return <Empty title="No timestamps found in this card">Use the event form instead (E).</Empty>;
  return (
    <>
      <div className="muted small">
        One event per timestamped line. The card becomes evidence for each event you add.
      </div>
      <ul className="suggestions">
        {/* the server's list for one card, which does not change: a line's place is its identity */}
        {q.data.map((s, i) => (
          <SuggestionRow
            key={i}
            s={s}
            done={s.already_added || added.has(i)}
            onEdit={() => onEdit(s)}
            onAdd={() => onAdd(s, i)}
          />
        ))}
      </ul>
    </>
  );
}

export interface SuggestionsProps {
  invId: string;
  cardId: string;
  onClose: () => void;
  onSaved: () => void;
  /** Open the event form on a suggestion instead of adding it as is. */
  onEdit: (d: EventDraft) => void;
}

/** The events suggested from a card's timestamped lines: add each as is, or edit it first. */
export function Suggestions({ invId, cardId, onClose, onSaved, onEdit }: SuggestionsProps): ReactElement {
  // read afresh each time the dialog opens: which lines are already added changes as events are made
  const q = useQuery({
    queryKey: ["suggest", cardId],
    queryFn: () => api.post<Suggestion[]>(`/investigations/${invId}/events/suggest`, { card_id: cardId }),
    staleTime: 0,
    gcTime: 0,
  });
  const [added, setAdded] = useState<Set<number>>(new Set());
  /** Add line `i` as an event (a failure is shown by its row). */
  const add = async (s: Suggestion, i: number): Promise<void> => {
    await api.post(`/investigations/${invId}/events`, {
      occurred_at: s.occurred_at,
      precision: s.precision,
      kind: s.kind,
      source: s.source,
      target: s.target,
      principal: s.principal,
      observables: s.observables,
      description_analyst: s.description_analyst,
      card_id: cardId,
    });
    setAdded((a) => new Set(a).add(i));
    onSaved();
  };
  return (
    <Modal title="Make events from this card" onClose={onClose} wide>
      <SuggestionList q={q} added={added} onEdit={(s) => onEdit(suggestionDraft(s, cardId))} onAdd={add} />
    </Modal>
  );
}
