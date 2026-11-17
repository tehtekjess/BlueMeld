// Add findings, the review: the evidence (always saved), the values to tag, and the events to make.
import type { ReactElement } from "react";
import { EVENT_KIND_LABEL, EVIDENCE_TYPE_LABEL, fmtUtc } from "@shared/format";
import { obsLabel } from "@shared/observables/labels";
import { Term } from "@shared/ui/Term";
import type { FindingsPreview, FindingsValue, SuggestedEvent } from "@shared/types";
import { valueKey, type FindingsPicks } from "./findingsDraft";

export interface FindingsReviewProps {
  preview: FindingsPreview;
  /** The caption the evidence is saved with. */
  caption: string;
  source: string;
  /** A search was given: it is saved as a query card. */
  hasQuery: boolean;
  picks: FindingsPicks;
  onPicks: (p: FindingsPicks) => void;
}

/** What the board already knows of a value. */
function ValueBadges({ v }: { v: FindingsValue }): ReactElement {
  return (
    <>
      {v.on_board && <span className="badge">on the board</span>}
      {v.known_system && <span className="badge badge-info">known system</span>}
      {v.common && <span className="badge badge-warn">common</span>}
      {v.ioc_candidate && <span className="badge badge-outline">usually an IOC</span>}
    </>
  );
}

interface ValueRowProps {
  v: FindingsValue;
  pick: { on: boolean; ioc: boolean };
  onPick: (p: { on: boolean; ioc: boolean }) => void;
}

/** One value: tag it or not, and flag it as an IOC or not. */
function ValueRow({ v, pick, onPick }: ValueRowProps): ReactElement {
  return (
    <li className="row-wrap">
      <label className="check small">
        <input type="checkbox" checked={pick.on} onChange={(e) => onPick({ ...pick, on: e.target.checked })} />{" "}
        <span className="muted">{obsLabel(v.type, v.subtype)}</span> <span className="mono">{v.value}</span>
      </label>
      <ValueBadges v={v} />
      <span className="spacer" />
      <label className="check small">
        <input
          type="checkbox"
          role="switch"
          aria-label={`Flag ${v.value} as an IOC`}
          checked={pick.ioc}
          disabled={!pick.on}
          onChange={(e) => onPick({ ...pick, ioc: e.target.checked })}
        />{" "}
        IOC
      </label>
    </li>
  );
}

/** One event: make it or not. */
function EventRow({ e, on, onPick }: { e: SuggestedEvent; on: boolean; onPick: (on: boolean) => void }): ReactElement {
  return (
    <li>
      <label className="check small">
        <input type="checkbox" checked={on} onChange={(x) => onPick(x.target.checked)} />{" "}
        <span className={`ekind ekind-${e.kind}`}>{EVENT_KIND_LABEL[e.kind] || e.kind}</span>{" "}
        <span className="mono">{fmtUtc(e.occurred_at, e.precision)}</span>
        {e.source && <span className="mono"> {e.source.value}</span>}
        {(e.source ?? e.target) && <span className="muted"> →</span>}
        {e.target && <span className="mono"> {e.target.value}</span>}
      </label>
      <div className="mono small sugg-line">{e.description_analyst}</div>
    </li>
  );
}

function ValuesSection({ preview, picks, onPicks }: Omit<FindingsReviewProps, "caption" | "source" | "hasQuery">) {
  const ticked = preview.observables.filter((v) => picks.values[valueKey(v)]?.on).length;
  const setPick = (v: FindingsValue, p: { on: boolean; ioc: boolean }): void =>
    onPicks({ ...picks, values: { ...picks.values, [valueKey(v)]: p } });
  return (
    <section aria-label="Values to tag">
      <div className="section-title">
        Values to tag as <Term id="observable">observables</Term>{" "}
        <span className="muted">
          ({ticked} of {preview.observables.length})
        </span>
      </div>
      {preview.observables.length > 0 && (
        <div className="muted small">
          Untick a value to leave it untagged; switch on <Term id="ioc">IOC</Term> for one that points to the attacker.
        </div>
      )}
      {preview.observables.length ? (
        <ul className="suggestions">
          {preview.observables.map((v) => (
            <ValueRow
              key={valueKey(v)}
              v={v}
              pick={picks.values[valueKey(v)] ?? { on: false, ioc: false }}
              onPick={(p) => setPick(v, p)}
            />
          ))}
        </ul>
      ) : (
        <div className="muted small">No values found in the text.</div>
      )}
    </section>
  );
}

function EventsSection({ preview, picks, onPicks }: Omit<FindingsReviewProps, "caption" | "source" | "hasQuery">) {
  const setPick = (i: number, on: boolean): void =>
    onPicks({ ...picks, events: picks.events.map((x, j) => (j === i ? on : x)) });
  return (
    <section aria-label="Events to make">
      <div className="section-title">
        <Term id="event">Events</Term>{" "}
        <span className="muted">
          ({picks.events.filter(Boolean).length} of {preview.events.length})
        </span>
      </div>
      {preview.events.length ? (
        <ul className="suggestions">
          {/* the server's list for one text, which does not change while reviewed: a line's place is its identity */}
          {preview.events.map((e, i) => (
            <EventRow key={i} e={e} on={picks.events[i] ?? false} onPick={(on) => setPick(i, on)} />
          ))}
        </ul>
      ) : (
        <div className="muted small">No timestamped lines, so no events.</div>
      )}
    </section>
  );
}

/** The review: what is saved as evidence, and checklists of the values and events to keep. */
export function FindingsReview(props: FindingsReviewProps): ReactElement {
  const { preview, caption, source, hasQuery } = props;
  return (
    <>
      <section aria-label="Evidence">
        <div className="section-title">
          <Term id="evidence">Evidence</Term> (always saved)
        </div>
        <div className="callout small">
          <strong>{EVIDENCE_TYPE_LABEL[preview.evidence_type] ?? preview.evidence_type}</strong> from {source}:{" "}
          {caption}
          {hasQuery && <div className="muted">The search is saved too, as a query card the evidence replies to.</div>}
        </div>
      </section>
      <ValuesSection {...props} />
      <EventsSection {...props} />
      {preview.events.length > 0 && (
        <div className="muted small">
          Each event is made from the evidence card, and its source and target are tagged with it.
        </div>
      )}
    </>
  );
}
