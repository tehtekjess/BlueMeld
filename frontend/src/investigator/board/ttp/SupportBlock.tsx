// "Events and evidence": what a TTP report cites, and the board's events and evidence to add.
// Events may come from adjacent boards (added from Peek).
import type { ReactElement } from "react";
import { X } from "lucide-react";
import { api } from "@shared/api";
import { EventSummary } from "@shared/board/EventSummary";
import { EVIDENCE_TYPE_LABEL } from "@shared/format";
import { QueryFailure } from "@shared/ui/QueryFailure";
import { Term } from "@shared/ui/Term";
import { useExclusiveSubmit, useSubmit, type ExclusiveSubmit, type Submit } from "@shared/ui/useSubmit";
import type { Evidence, FormField, TTPReport } from "@shared/types";
import { useEvents, useEvidence } from "../../data";
import { useBoardCtx } from "../ctx";
import { FieldMarker } from "./FieldMarker";
import type { FormCall } from "./formCalls";

/** "2026-03-14T08:14:05": an ISO time cut to the second. */
const ISO_SECONDS_CHARS = 19;
/** How much of an event's description its option shows. */
const EVENT_OPTION_CHARS = 80;
/** How much of a cited evidence item's text shows when it has no caption or file name. */
const CITED_TEXT_CHARS = 80;
/** How much of an evidence item's text its option shows. */
const EVIDENCE_OPTION_CHARS = 70;

function evidenceType(e: Evidence): string {
  return EVIDENCE_TYPE_LABEL[e.evidence_type] || e.evidence_type;
}

interface SectionProps {
  t: TTPReport;
  call: FormCall;
}

/** Citing and removing in one list: each waits until the report has reloaded, so a second pick or click
 * before the list shows the first repeats nothing. */
function useCiteCalls(call: FormCall): { cite: Submit<[() => Promise<unknown>]>; remove: ExclusiveSubmit<string> } {
  const cite = useSubmit((fn: () => Promise<unknown>) => call(fn));
  const remove = useExclusiveSubmit<string>();
  return { cite, remove };
}

function CitedEvents({ t, call }: SectionProps): ReactElement {
  const b = useBoardCtx();
  const { cite, remove } = useCiteCalls(call);
  const events = useEvents(b.invId);
  const cited = new Set(t.events.map((e) => e.id));
  const free = (events.data ?? []).filter((e) => !cited.has(e.id));
  return (
    <>
      <ol className="r-timeline">
        {t.events.map((e) => (
          <li key={e.id}>
            <div className="row" style={{ alignItems: "flex-start", gap: 6 }}>
              <div className="grow" style={{ minWidth: 0 }}>
                <EventSummary ev={e} compact />
                {e.investigation_id !== b.invId && <span className="badge badge-outline">from another board</span>}
              </div>
              <button
                type="button"
                className="icon-x"
                aria-label="Remove the event"
                disabled={remove.running !== null}
                onClick={() => void remove.run(e.id, () => call(() => api.del(`/ttp-reports/${t.id}/events/${e.id}`)))}
              >
                <X size={12} />
              </button>
            </div>
          </li>
        ))}
      </ol>
      {free.length > 0 && (
        <select
          className="select input-sm"
          value=""
          disabled={cite.busy}
          onChange={(e) => {
            const id = e.target.value;
            if (id) void cite.submit(() => api.post(`/ttp-reports/${t.id}/events`, { id }));
          }}
          aria-label="Add an event"
        >
          <option value="">+ Cite an event from this board…</option>
          {free.map((e) => (
            <option key={e.id} value={e.id}>
              {(e.occurred_at || "time unknown").slice(0, ISO_SECONDS_CHARS).replace("T", " ")} ·{" "}
              {e.description_analyst.slice(0, EVENT_OPTION_CHARS) || e.kind}
            </option>
          ))}
        </select>
      )}
      <QueryFailure query={events} errorTitle="Could not load the board's events" />
    </>
  );
}

function CitedEvidence({ t, call }: SectionProps): ReactElement {
  const b = useBoardCtx();
  const { cite, remove } = useCiteCalls(call);
  const evidence = useEvidence(b.invId);
  const cited = new Set(t.evidence.map((e) => e.id));
  const free = (evidence.data ?? []).filter((e) => !cited.has(e.id) && !e.tombstoned);
  return (
    <>
      <ul className="r-evidence" style={{ marginTop: 8 }}>
        {t.evidence.map((e) => (
          <li key={e.id}>
            <span className="badge">{evidenceType(e)}</span>
            <span className="grow ellipsis">
              {e.caption || e.filename || (e.text || "").slice(0, CITED_TEXT_CHARS) || e.id}
            </span>
            <button
              type="button"
              className="icon-x"
              aria-label="Remove the evidence"
              disabled={remove.running !== null}
              onClick={() => void remove.run(e.id, () => call(() => api.del(`/ttp-reports/${t.id}/evidence/${e.id}`)))}
            >
              <X size={12} />
            </button>
          </li>
        ))}
      </ul>
      {free.length > 0 && (
        <select
          className="select input-sm"
          value=""
          disabled={cite.busy}
          onChange={(e) => {
            const id = e.target.value;
            if (id) void cite.submit(() => api.post(`/ttp-reports/${t.id}/evidence`, { id }));
          }}
          aria-label="Add evidence"
        >
          <option value="">+ Cite evidence…</option>
          {free.map((e) => (
            <option key={e.id} value={e.id}>
              {evidenceType(e)} · {e.caption || e.filename || (e.text || "").slice(0, EVIDENCE_OPTION_CHARS)}
            </option>
          ))}
        </select>
      )}
      <QueryFailure query={evidence} errorTitle="Could not load the board's evidence" />
    </>
  );
}

export interface SupportBlockProps {
  t: TTPReport;
  /** The template's "support" field, when it has one: its state shows in the heading. */
  f?: FormField;
  call: FormCall;
}

/** The events and evidence behind the report; events may come from adjacent boards. */
export function SupportBlock({ t, f, call }: SupportBlockProps): ReactElement {
  return (
    <section className="tf-sec" id="ttp-field-support">
      <div className="tf-label row" style={{ gap: 6 }}>
        <Term id="evidence">Events and evidence</Term>
        {f && (
          <span className="row" style={{ gap: 4, fontWeight: 400 }}>
            <FieldMarker f={f} />
          </span>
        )}
      </div>
      <CitedEvents t={t} call={call} />
      <CitedEvidence t={t} call={call} />
      <div className="faint tiny">
        Events from <Term id="adjacent">adjacent boards</Term> can be added from <Term id="peek">Peek</Term> (N).
      </div>
    </section>
  );
}
