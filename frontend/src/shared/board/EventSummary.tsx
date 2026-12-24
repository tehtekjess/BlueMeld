// An event: one line with its kind, time, the systems it went between, who acted and its review
// state (wrapping only in a narrow pane), then its descriptions. Shared by the board, TTP views, the map modals, and
// Management's live view.
import type { ReactElement } from "react";
import { Lock, ShieldCheck } from "lucide-react";
import type { SystemRef, TimelineEvent } from "../types";
import { EVENT_KIND_LABEL, fmtUtc } from "../format";
import { obsLabel } from "../observables/labels";
import { cx } from "../ui/cx";
import { ObservablePill } from "./ObservablePill";
import { SystemPill } from "./SystemPill";

/** Event kinds that happen on one system: with only a target, it is where they happened. */
const HOST_LOCAL: ReadonlySet<string> = new Set([
  "execution",
  "persistence",
  "credential",
  "discovery",
  "containment",
  "other",
]);

export interface EventSummaryProps {
  ev: TimelineEvent;
  compact?: boolean;
  /** The event's card lists its values under the summary, so the summary doesn't. */
  valuesBelow?: boolean;
  /** Management and TTP views lead with the management description. */
  audience?: "team" | "management";
  onSystem?: (systemId: string) => void;
}

type OnSystem = EventSummaryProps["onSystem"];

/** "vetted" (cited by a released report) or "working"; nothing when the view doesn't say. */
function VettedBadge({ vetted }: { vetted: boolean | undefined }): ReactElement | null {
  if (vetted === undefined) return null;
  return (
    <span
      className={cx("badge", vetted ? "badge-ok" : "badge-outline")}
      title={vetted ? "Cited by a report Management has" : "Working: not yet in a released report"}
    >
      {vetted ? (
        <>
          <ShieldCheck size={10} /> vetted
        </>
      ) : (
        "working"
      )}
    </span>
  );
}

function Endpoint({
  s,
  onSystem,
  unknown,
}: {
  s: SystemRef | null;
  onSystem: OnSystem;
  unknown: string;
}): ReactElement {
  if (!s)
    return (
      <span className="node-pill ghost" title={unknown}>
        ?
      </span>
    );
  return <SystemPill s={s} onClick={onSystem ? () => onSystem(s.system_id) : undefined} />;
}

/** Source → target; or "on" the one system for a host-local event without a source. */
function Route({ ev, onSystem }: { ev: TimelineEvent; onSystem: OnSystem }): ReactElement {
  const target = ev.target;
  if (!ev.source && target && HOST_LOCAL.has(ev.kind))
    return (
      <>
        <span className="muted small">on</span>
        <Endpoint s={target} onSystem={onSystem} unknown="Unknown destination" />
      </>
    );
  return (
    <>
      <Endpoint s={ev.source} onSystem={onSystem} unknown="Unknown origin" />
      <span className="arrow">→</span>
      <Endpoint s={target} onSystem={onSystem} unknown="Unknown destination" />
    </>
  );
}

function RouteLine({ ev, onSystem }: { ev: TimelineEvent; onSystem: OnSystem }): ReactElement | null {
  if (!ev.source && !ev.target) return null;
  return (
    <span className="event-route">
      <Route ev={ev} onSystem={onSystem} />
      {ev.principal && (
        <span className="muted small mono" title={obsLabel(ev.principal.type, ev.principal.subtype)}>
          as {ev.principal.value}
        </span>
      )}
    </span>
  );
}

/** The kind, the time, the route and who acted, then the review state: "Containment 2026-09-21
 * 16:31:40Z on WKS-FIN-07" on one line. */
function TopLine({ ev, onSystem }: { ev: TimelineEvent; onSystem: OnSystem }): ReactElement {
  return (
    <div className="event-sum-top">
      <span className={`ekind ekind-${ev.kind}`}>{EVENT_KIND_LABEL[ev.kind] || ev.kind}</span>
      <span className="mono small">{fmtUtc(ev.occurred_at, ev.precision)}</span>
      <RouteLine ev={ev} onSystem={onSystem} />
      <VettedBadge vetted={ev.vetted} />
      {ev.frozen_by && (
        <span
          className="badge badge-warn"
          title="Cited by a TTP report under review; edit it after the report is returned"
        >
          <Lock size={10} /> in review
        </span>
      )}
    </div>
  );
}

/** The descriptions and observables under the route; a compact summary shows the main one only. */
function Details({
  ev,
  compact,
  valuesBelow,
  mgmt,
}: Pick<EventSummaryProps, "ev" | "compact" | "valuesBelow"> & { mgmt: boolean }): ReactElement {
  const main = mgmt ? ev.description_management || ev.description_analyst : ev.description_analyst;
  return (
    <>
      {main && <div className="event-desc">{main}</div>}
      {!compact && !mgmt && ev.description_management && (
        <div className="event-mgmt">
          <span className="label">For management</span> {ev.description_management}
        </div>
      )}
      {!compact && !valuesBelow && ev.observables.length > 0 && (
        <div className="event-obs">
          {ev.observables.map((o) => (
            <ObservablePill key={o.observable_id} o={o} />
          ))}
        </div>
      )}
    </>
  );
}

export function EventSummary(props: EventSummaryProps): ReactElement {
  const { ev, compact, valuesBelow, audience = "team", onSystem } = props;
  return (
    <div className={cx("event-sum", compact && "compact")}>
      <TopLine ev={ev} onSystem={onSystem} />
      <Details ev={ev} compact={compact} valuesBelow={valuesBelow} mgmt={audience === "management"} />
    </div>
  );
}
