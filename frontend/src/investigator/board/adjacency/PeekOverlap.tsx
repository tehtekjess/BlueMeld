// What Peek shows of an adjacent board: the shared values, and its events, cards and TTP
// reports on them. Events can be cited in the TTP draft open in the drawer.
import type { ReactElement } from "react";
import { GitMerge, Link2 } from "lucide-react";
import { api } from "@shared/api";
import { EventSummary } from "@shared/board/EventSummary";
import { ActorBadge } from "@shared/ttp/ActorBadge";
import { TechniqueLabel } from "@shared/ttp/TechniqueLabel";
import { TtpKey } from "@shared/ttp/TtpKey";
import { TtpStatusPill } from "@shared/ttp/TtpStatusPill";
import { Button } from "@shared/ui/Button";
import { useSubmit } from "@shared/ui/useSubmit";
import { toast } from "@shared/toast";
import { ago } from "@shared/format";
import type { Peek, TimelineEvent, TTPReport } from "@shared/types";
import { useTTPReport } from "../../data";
import { useSystemPanel } from "../../systems/context";
import { canEdit, useBoardCtx, type OtherBoard } from "../ctx";
import { SharedValues } from "./SharedValues";

/** A peeked card's body is cut to this many characters. */
const PEEK_CARD_CHARS = 600;

function None(): ReactElement {
  return <div className="muted small">None.</div>;
}

function SharedSection({ p, other }: { p: Peek; other: OtherBoard }): ReactElement {
  const b = useBoardCtx();
  const systemPanel = useSystemPanel();
  // busy until the board has reloaded and Peek shows the link
  const link = useSubmit(() => b.adjacency.link(p.investigation.id));
  return (
    <section className="tf-sec">
      <div className="tf-label">Shared</div>
      <SharedValues overlap={p} onSystem={systemPanel.open} />
      <div className="row wrap" style={{ gap: 6 }}>
        {!p.linked && b.perms.can_link && (
          <Button size="sm" icon={<Link2 size={13} />} busy={link.busy} onClick={() => void link.submit()}>
            Link
          </Button>
        )}
        {p.linked && <span className="badge badge-accent">linked: {p.linked.replace(/_/g, " ")}</span>}
        {b.perms.can_merge && (
          <Button size="sm" icon={<GitMerge size={13} />} onClick={() => b.adjacency.consolidate(other)}>
            Consolidate…
          </Button>
        )}
      </div>
    </section>
  );
}

/** "In BLUE1-T4", or a button that cites the event in the draft: it waits until the draft shows the
 * event, so a second click cites nothing again. */
function CiteEvent({ e, draft, cited }: { e: TimelineEvent; draft: TTPReport; cited: boolean }): ReactElement {
  const b = useBoardCtx();
  const add = useSubmit(async () => {
    await api.post(`/ttp-reports/${draft.id}/events`, { id: e.id });
    toast(`Added to ${draft.key}`);
    await b.changed();
  });
  return (
    <div className="row small">
      <span className="spacer" />
      {cited ? (
        <span className="badge badge-ok">in {draft.key}</span>
      ) : (
        <button type="button" className="linklike tiny" disabled={add.busy} onClick={() => void add.submit()}>
          Add to TTP draft {draft.key}
        </button>
      )}
    </div>
  );
}

function EventsSection({ events }: { events: TimelineEvent[] }): ReactElement {
  const b = useBoardCtx();
  const systemPanel = useSystemPanel();
  const draftQ = useTTPReport(b.ttpId);
  const draft = draftQ.data?.editable && canEdit(b) ? draftQ.data : null;
  const cited = new Set((draft?.events ?? []).map((e) => e.id));
  return (
    <section className="tf-sec">
      <div className="tf-label">
        Their events on the shared systems <span className="badge">{events.length}</span>
      </div>
      {events.length ? (
        <ol className="r-timeline">
          {events.map((e) => (
            <li key={e.id}>
              <EventSummary ev={e} compact onSystem={systemPanel.open} />
              {draft && <CiteEvent e={e} draft={draft} cited={cited.has(e.id)} />}
            </li>
          ))}
        </ol>
      ) : (
        <None />
      )}
      {/* when the open report failed to load, its drawer says why: don't claim none is open */}
      {!draft && !draftQ.isError && events.length > 0 && (
        <div className="faint tiny">Open one of your draft TTP reports to cite these events in it.</div>
      )}
    </section>
  );
}

function CardsSection({ cards }: { cards: Peek["cards"] }): ReactElement {
  return (
    <section className="tf-sec">
      <div className="tf-label">
        Their cards mentioning the shared values <span className="badge">{cards.length}</span>
      </div>
      {cards.length ? (
        <ul className="plain-list compact">
          {cards.map((c) => (
            <li key={c.id}>
              <div className="faint tiny">
                {c.kind} · {ago(c.created_at)}
                {c.evidence_id && " · evidence"}
              </div>
              <pre className="card-pre small peek-pre">{c.body.slice(0, PEEK_CARD_CHARS)}</pre>
            </li>
          ))}
        </ul>
      ) : (
        <None />
      )}
    </section>
  );
}

interface ReportsSectionProps {
  reports: Peek["ttp_reports"];
  other: OtherBoard;
  onClose: () => void;
}

function ReportsSection({ reports, other, onClose }: ReportsSectionProps): ReactElement {
  const b = useBoardCtx();
  return (
    <section className="tf-sec">
      <div className="tf-label">
        Their TTP reports <span className="badge">{reports.length}</span>
      </div>
      {reports.length ? (
        <ul className="ttp-rows">
          {reports.map((t) => (
            <li key={t.id}>
              <button
                type="button"
                className="ttp-row"
                title="Hop to that board with the report open"
                onClick={() => {
                  onClose();
                  b.adjacency.hop(other, t.id);
                }}
              >
                <div className="row" style={{ gap: 6, minWidth: 0 }}>
                  <TtpKey k={t.key} />
                  <span className="grow ellipsis">
                    <TechniqueLabel attackId={t.attack_id} name={t.technique_name} tactic={t.tactic} />
                  </span>
                  {t.status_label && <TtpStatusPill status={t.status_label} />}
                  {t.threat_actor && <ActorBadge actor={t.threat_actor} size="sm" />}
                </div>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <None />
      )}
    </section>
  );
}

export interface PeekOverlapProps {
  p: Peek;
  /** The peeked board. */
  other: OtherBoard;
  /** Closes the drawer (before hopping to one of its reports). */
  onClose: () => void;
}

/** The sections of a peek: shared values, their events, cards and TTP reports. */
export function PeekOverlap({ p, other, onClose }: PeekOverlapProps): ReactElement {
  return (
    <>
      <SharedSection p={p} other={other} />
      <EventsSection events={p.events} />
      <CardsSection cards={p.cards} />
      <ReportsSection reports={p.ttp_reports} other={other} onClose={onClose} />
    </>
  );
}
