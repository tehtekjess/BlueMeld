import type { ReactElement, ReactNode } from "react";
import type { Evidence, ObservableRef, TTPReport, TTPSnapshot } from "../types";
import { fmtUtc } from "../format";
import { evidenceDownloadUrl } from "../board/evidence";
import { cx } from "../ui/cx";
import { Tlp } from "../ui/Tlp";
import { ActorBadge } from "./ActorBadge";
import { SECTION_VIEWS } from "./sectionViews";
import { TTP_SECTIONS, type TtpSection, type TtpSectionProps } from "./sections";
import { TechniqueLabel } from "./TechniqueLabel";

export interface TTPViewProps {
  ttp: TTPReport | TTPSnapshot;
  /** team: the authoring team; intel: the Intel cell; management: a released version. */
  audience?: "team" | "intel" | "management";
  sectionExtra?: Partial<Record<TtpSection, ReactNode>>;
  eventExtra?: (eventId: string) => ReactNode;
  onSystem?: (systemId: string) => void;
  onObservable?: (o: ObservableRef) => void;
  onActor?: (actorId: string) => void;
  onInvestigation?: (id: string) => void;
  /** Management: only evidence marked management-visible is downloadable. */
  evidenceHref?: (e: Evidence) => string | null;
  hide?: TtpSection[];
}

const defaultHref = (e: Evidence): string | null => (e.tombstoned ? null : evidenceDownloadUrl(e.id));

/** Read-only TTP report: a live report (team, Intel) or a frozen version snapshot (Management).
 * Replaces the investigation-level ReportView of data model v1. */
export function TTPView({
  ttp,
  audience = "team",
  sectionExtra,
  eventExtra,
  onSystem,
  onObservable,
  onActor,
  onInvestigation,
  evidenceHref,
  hide = [],
}: TTPViewProps): ReactElement {
  const mgmt = audience === "management";
  const common: Omit<TtpSectionProps, "extra"> = {
    ttp,
    mgmt,
    eventExtra,
    onSystem,
    onObservable,
    onInvestigation,
    evIndex: new Map(ttp.evidence.map((e, i) => [e.id, i + 1])),
    href: evidenceHref ?? defaultHref,
  };
  return (
    <div className={cx("rview", "ttpview", mgmt && "rview-mgmt")}>
      <TTPViewHead ttp={ttp} onActor={onActor} />
      {TTP_SECTIONS.filter((s) => !hide.includes(s)).map((s) => {
        const View = SECTION_VIEWS[s];
        return <View key={s} {...common} extra={sectionExtra?.[s]} />;
      })}
    </div>
  );
}

/** Technique, actor, when, confidence and TLP. */
function TTPViewHead({
  ttp,
  onActor,
}: {
  ttp: TTPReport | TTPSnapshot;
  onActor?: (actorId: string) => void;
}): ReactElement {
  const actor = ttp.threat_actor;
  const tlp = "tlp" in ttp ? ttp.tlp : null;
  return (
    <div className="ttpview-head">
      <TechniqueLabel t={ttp.technique} attackId={ttp.attack_id} tactic={ttp.tactic} />
      <ActorBadge
        actor={actor}
        confidence={ttp.attribution_confidence}
        onClick={onActor && actor ? () => onActor(actor.id) : undefined}
      />
      <span className="small muted">
        {ttp.first_seen ? fmtUtc(ttp.first_seen, ttp.precision) : "time unknown"}
        {ttp.last_seen && ttp.last_seen !== ttp.first_seen ? ` → ${fmtUtc(ttp.last_seen, ttp.precision)}` : ""}
      </span>
      <span className="badge badge-accent">{ttp.confidence} confidence</span>
      {tlp && <Tlp tlp={tlp} />}
    </div>
  );
}
