// How each section of the read-only TTP report view renders, keyed by section. A section renders
// nothing when it has nothing to say (an assessment not written, no investigations).
import type { ReactElement } from "react";
import type { TimelineEvent } from "../types";
import { fmtUtc } from "../format";
import { EventSummary } from "../board/EventSummary";
import { ObservablePill } from "../board/ObservablePill";
import { SystemPill } from "../board/SystemPill";
import { useLabels } from "../auth";
import { EvidenceSection } from "./EvidenceSection";
import { FieldsSection } from "./FieldsSection";
import { Missing } from "./Missing";
import { RSection } from "./RSection";
import type { TtpSection, TtpSectionProps } from "./sections";

const SYSTEM_ROLES = ["source", "target", "affected"] as const;

function SummaryBody({ ttp, mgmt }: TtpSectionProps): ReactElement {
  if (mgmt) return ttp.management_text ? <p className="rview-lead">{ttp.management_text}</p> : <Missing />;
  return ttp.behavior ? <p>{ttp.behavior}</p> : <Missing text="Describe the behavior." />;
}

/** "Behavior", with the text drafted for Management; Management reads "What happened". */
function SummarySection(p: TtpSectionProps): ReactElement {
  const labels = useLabels();
  const { ttp, mgmt, extra } = p;
  return (
    <RSection title={mgmt ? "What happened" : "Behavior"} extra={extra}>
      <SummaryBody {...p} />
      {!mgmt && (
        <div className="ttpview-mgmt">
          <span className="label">For {labels.management.toLowerCase()}</span>{" "}
          {ttp.management_text || (
            <span className="muted">Not written yet (the team drafts it; the {labels.intel_cell} lead finalizes).</span>
          )}
        </div>
      )}
    </RSection>
  );
}

/** The Intel cell's assessment and attribution rationale, when either is written. */
function AssessmentSection({ ttp, extra }: TtpSectionProps): ReactElement | null {
  const labels = useLabels();
  if (!ttp.intel_assessment && !ttp.attribution_rationale) return null;
  return (
    <RSection title={`${labels.intel_cell} assessment`} extra={extra}>
      {ttp.intel_assessment && <p>{ttp.intel_assessment}</p>}
      {ttp.attribution_rationale && (
        <p className="small">
          <span className="label">Attribution</span> {ttp.attribution_rationale}
        </p>
      )}
    </RSection>
  );
}

/** The systems by role: where it came from, where it landed, what else it touched. */
function SystemsSection({ ttp, extra, onSystem }: TtpSectionProps): ReactElement {
  const byRole = (role: string) => ttp.systems.filter((s) => s.role === role);
  return (
    <RSection title="Systems" count={ttp.systems.length} extra={extra}>
      {ttp.systems.length ? (
        <div className="ttp-roles">
          {SYSTEM_ROLES.map((role) =>
            byRole(role).length ? (
              <div key={role} className="ttp-role">
                <span className="label">{role}</span>
                {byRole(role).map((s) => (
                  <SystemPill
                    key={s.system_id + role}
                    s={s}
                    title={s.role_label}
                    onClick={onSystem ? () => onSystem(s.system_id) : undefined}
                  />
                ))}
              </div>
            ) : null,
          )}
        </div>
      ) : (
        <Missing />
      )}
    </RSection>
  );
}

/** Observables, those filling a template field first, then the general supporting ones. */
function ObservablesSection({ ttp, mgmt, extra, onObservable }: TtpSectionProps): ReactElement {
  const general = ttp.observables.filter((o) => !o.field_key);
  return (
    <RSection title={mgmt ? "Indicators and details" : "Observables"} count={ttp.observables.length} extra={extra}>
      {ttp.observables.length ? (
        <table className="table rview-table">
          <tbody>
            {[...ttp.observables.filter((o) => o.field_key), ...general].map((o) => (
              <tr key={o.observable_id + o.field_key}>
                <td className="nowrap small muted">{o.field_label || "Supporting"}</td>
                <td>
                  <ObservablePill o={o} onClick={onObservable ? () => onObservable(o) : undefined} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <Missing />
      )}
    </RSection>
  );
}

/** The evidence an event cites, by number. */
function EvidenceRefs({ ids, evIndex }: { ids: string[]; evIndex: ReadonlyMap<string, number> }): ReactElement | null {
  if (!ids.length) return null;
  return (
    <span className="ev-refs">
      {ids.map((id) => (
        <span key={id} className="ev-ref" title={id}>
          E{evIndex.get(id) ?? "?"}
        </span>
      ))}
    </span>
  );
}

function EventItem({ e, p }: { e: TimelineEvent; p: TtpSectionProps }): ReactElement {
  if (p.mgmt)
    return (
      <li className="tl-item">
        <div className="tl-when mono">{fmtUtc(e.occurred_at, e.precision)}</div>
        <div className="tl-what">{e.description_management || e.description_analyst}</div>
      </li>
    );
  return (
    <li className="tl-item">
      <EventSummary ev={e} onSystem={p.onSystem} />
      <div className="row small">
        <EvidenceRefs ids={e.evidence_ids} evIndex={p.evIndex} />
        <span className="muted">{e.confidence} confidence</span>
        {p.eventExtra?.(e.id)}
      </div>
    </li>
  );
}

/** "Supporting events"; Management reads a plain timeline. */
function EventsSection(p: TtpSectionProps): ReactElement {
  const { ttp, mgmt, extra } = p;
  return (
    <RSection title={mgmt ? "Timeline" : "Supporting events"} count={ttp.events.length} extra={extra}>
      {ttp.events.length ? (
        <ol className="rview-timeline">
          {ttp.events.map((e) => (
            <EventItem key={e.id} e={e} p={p} />
          ))}
        </ol>
      ) : (
        <Missing />
      )}
    </RSection>
  );
}

/** The investigations the report draws on, when there are any. */
function InvestigationsSection({ ttp, extra, onInvestigation }: TtpSectionProps): ReactElement | null {
  const labels = useLabels();
  if (!ttp.investigations.length) return null;
  return (
    <RSection title={labels.investigations || "Investigations"} count={ttp.investigations.length} extra={extra}>
      <ul className="rview-list">
        {ttp.investigations.map((i) => (
          <li key={i.id}>
            {onInvestigation ? (
              <button type="button" className="linklike" onClick={() => onInvestigation(i.id)}>
                #{i.number} {i.title}
              </button>
            ) : (
              <>
                #{i.number} {i.title}
              </>
            )}
            {i.status && <span className="muted small"> · {i.status}</span>}
          </li>
        ))}
      </ul>
    </RSection>
  );
}

/** Each section's view. */
export const SECTION_VIEWS: Readonly<Record<TtpSection, (p: TtpSectionProps) => ReactElement | null>> = {
  summary: SummarySection,
  assessment: AssessmentSection,
  fields: FieldsSection,
  systems: SystemsSection,
  observables: ObservablesSection,
  events: EventsSection,
  evidence: EvidenceSection,
  investigations: InvestigationsSection,
};
