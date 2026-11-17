// "Link to another value": record how one value relates to another of the team's values, such as
// a domain that resolves to an address. Pick how they are linked, find the other value, and say
// why if you like. On the mind map, a link between values on two boards connects the boards.

import { useEffect, useId, useState, type ReactElement } from "react";
import { useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { api } from "../api";
import type { RelationVerb, WorkspaceObservable } from "../types";
import { Button } from "../ui/Button";
import { Field } from "../ui/Field";
import { Modal } from "../ui/Modal";
import { QueryView } from "../ui/QueryView";
import { useSubmit } from "../ui/useSubmit";
import { obsLabel } from "./labels";
import { RELATION_VERBS, relationSentence } from "./relations";
import "./relations.css";

/** The search waits for this many characters, and this long after the last keystroke. */
const MIN_QUERY = 2;
const SEARCH_DELAY_MS = 250;
/** The most values listed under the search (exact matches first, then those that start with it). */
const MAX_LISTED = 20;
/** The most values the search returns (the API's cap). */
const SERVER_LIMIT = 500;

export interface LinkValueDialogProps {
  wsId: string;
  /** The value the link starts from. */
  from: { id: string; value: string };
  onClose: () => void;
  /** After the link is saved, with the sentence it makes ("a resolves to b"); the dialog closes once it settles. */
  onLinked: (sentence: string) => Promise<void> | void;
}

/** `value`, once it has stopped changing for `ms`. */
function useSettled(value: string, ms: number): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return settled;
}

export function LinkValueDialog({ wsId, from, onClose, onLinked }: LinkValueDialogProps): ReactElement {
  const [verb, setVerb] = useState<RelationVerb>("resolves_to");
  const [q, setQ] = useState("");
  const [target, setTarget] = useState<WorkspaceObservable | null>(null);
  const [note, setNote] = useState("");
  const searchId = useId();
  const save = useSubmit(
    async () => {
      if (!target) return;
      await api.post(`/observables/${from.id}/relations`, { to_id: target.id, verb, note });
      await onLinked(relationSentence(from.value, verb, target.value));
      onClose();
    },
    { ready: !!target },
  );
  return (
    <Modal
      title={`Link ${from.value} to another value`}
      onClose={onClose}
      footer={
        <>
          <span className="grow muted small">A link between values on two boards connects them on the mind map.</span>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={save.busy} disabled={!target} onClick={() => void save.submit()}>
            Link them
          </Button>
        </>
      }
    >
      <Field label="The other value" htmlFor={searchId}>
        <div className="search-box rel-search">
          <Search size={14} />
          <input
            id={searchId}
            className="input"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Part of an IP, a domain, a hash, an account…"
            autoComplete="off"
          />
        </div>
      </Field>
      <Candidates wsId={wsId} fromId={from.id} q={q} target={target} onPick={setTarget} />
      <Field label="How they are linked">
        <select className="select" value={verb} onChange={(e) => setVerb(e.target.value as RelationVerb)}>
          {RELATION_VERBS.map((v) => (
            <option key={v.value} value={v.value}>
              {v.label} ({v.hint})
            </option>
          ))}
        </select>
      </Field>
      <p className="rel-preview" aria-live="polite">
        <span className="mono">{from.value}</span> {RELATION_VERBS.find((v) => v.value === verb)?.label}{" "}
        {target ? <span className="mono">{target.value}</span> : <span className="faint">…</span>}
      </p>
      <Field label="Why you think so (optional)">
        <textarea
          className="input"
          rows={2}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="e.g. passive DNS on 2 October"
        />
      </Field>
    </Modal>
  );
}

/** The team's values matching the search (not the value the link starts from), each a button that picks it. */
function Candidates({
  wsId,
  fromId,
  q,
  target,
  onPick,
}: {
  wsId: string;
  fromId: string;
  q: string;
  target: WorkspaceObservable | null;
  onPick: (o: WorkspaceObservable) => void;
}): ReactElement {
  const query = useSettled(q.trim(), SEARCH_DELAY_MS);
  const found = useQuery({
    queryKey: ["ws-observables", wsId, query],
    queryFn: () => api.get<WorkspaceObservable[]>(`/workspaces/${wsId}/observables?q=${encodeURIComponent(query)}`),
    enabled: query.length >= MIN_QUERY,
  });
  if (query.length < MIN_QUERY)
    return <p className="small muted">Type part of the value to find it among the team&apos;s values.</p>;
  return (
    <QueryView query={found} errorTitle="Could not search the team's values" loadingLabel="Searching…">
      {(rows) => {
        const others = rows.filter((o) => o.id !== fromId);
        const listed = others.slice(0, MAX_LISTED);
        if (!listed.length) return <p className="small muted">None of the team&apos;s values match “{query}”.</p>;
        return (
          <>
            <div className="rel-results" role="group" aria-label="Values that match">
              {listed.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  className="rel-result"
                  aria-pressed={target?.id === o.id}
                  onClick={() => onPick(o)}
                >
                  <span className="rel-type">{obsLabel(o.type, o.subtype)}</span>
                  <span className="mono grow ellipsis">{o.value}</span>
                  <span className="faint tiny">
                    on {o.investigations} {o.investigations === 1 ? "board" : "boards"}
                  </span>
                </button>
              ))}
            </div>
            {others.length > MAX_LISTED && (
              <p className="small muted">
                The first {MAX_LISTED} of {others.length >= SERVER_LIMIT ? "many" : others.length}; type more of the
                value to narrow them.
              </p>
            )}
          </>
        );
      }}
    </QueryView>
  );
}
