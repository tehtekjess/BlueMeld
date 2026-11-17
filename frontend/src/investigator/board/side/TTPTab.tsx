// TTP reports tab: the board's reports, and the withdrawn ones on request.
import { useState, type ReactElement, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Crosshair, Plus } from "lucide-react";
import { api, qs } from "@shared/api";
import { ActorBadge } from "@shared/ttp/ActorBadge";
import { CompletenessMeter } from "@shared/ttp/CompletenessMeter";
import { TechniqueLabel } from "@shared/ttp/TechniqueLabel";
import { TtpKey } from "@shared/ttp/TtpKey";
import { TtpStatusPill } from "@shared/ttp/TtpStatusPill";
import { Button } from "@shared/ui/Button";
import { cx } from "@shared/ui/cx";
import { Empty } from "@shared/ui/Empty";
import { QueryState } from "@shared/ui/QueryState";
import { Term } from "@shared/ui/Term";
import { plural } from "@shared/format";
import type { TtpCounts, TTPReportRow } from "@shared/types";
import { qk, useTTPReports } from "../../data";
import { canEdit, useBoardCtx } from "../ctx";
import { queryStatus } from "./queryStatus";

/** Statuses in which a report's open gaps are the team's to fill. */
const TEAM_STATUSES: readonly string[] = ["draft", "returned"];

/** "4 reports · 1 draft · 2 in review", or what a report is when there are none. */
function countsLine(c: TtpCounts): ReactNode {
  if (!c.total)
    return (
      <>
        One report per <Term id="technique">technique</Term> occurrence.
      </>
    );
  return [
    plural(c.total, "report"),
    c.draft && `${c.draft} draft`,
    c.returned && `${c.returned} returned`,
    c.under_review && `${c.under_review} in review`,
    c.accepted && `${c.accepted} accepted`,
  ]
    .filter(Boolean)
    .join(" · ");
}

function TTPRow({ t }: { t: TTPReportRow }): ReactElement {
  const b = useBoardCtx();
  return (
    <li>
      <button type="button" className={cx("ttp-row", b.ttpId === t.id && "active")} onClick={() => b.openTtp(t.id)}>
        <div className="row" style={{ gap: 6, minWidth: 0 }}>
          <TtpKey k={t.key} />
          <span className="grow ellipsis">
            <TechniqueLabel attackId={t.attack_id} name={t.technique_name} tactic={t.tactic} />
          </span>
          {t.status_label && <TtpStatusPill status={t.status_label} />}
        </div>
        <div className="row small" style={{ gap: 8, minWidth: 0 }}>
          <span className="ellipsis grow muted">{t.title}</span>
          {t.threat_actor && <ActorBadge actor={t.threat_actor} size="sm" />}
          {!!t.blocking_gaps && TEAM_STATUSES.includes(t.status) && (
            <span className="badge badge-warn">{plural(t.blocking_gaps, "gap")}</span>
          )}
          {t.completeness && <CompletenessMeter c={t.completeness} compact />}
        </div>
      </button>
    </li>
  );
}

/** The withdrawn reports, collapsed until opened (a lead can open one and reopen it). */
function Withdrawn({
  rows,
  open,
  onToggle,
}: {
  rows: TTPReportRow[];
  open: boolean;
  onToggle: () => void;
}): ReactElement {
  return (
    <section className="ttp-withdrawn">
      <button type="button" className="section-title linkish" onClick={onToggle} aria-expanded={open}>
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />} Withdrawn ({rows.length})
      </button>
      {open && (
        <ul className="ttp-rows">
          {rows.map((t) => (
            <TTPRow key={t.id} t={t} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** The board's TTP reports, with New TTP report for the team. */
export function TTPTab(): ReactElement {
  const b = useBoardCtx();
  const rows = useTTPReports(b.invId);
  // withdrawn reports too, so a lead can open one and reopen it (under the board's key: live)
  const withdrawnQ = useQuery({
    queryKey: [...qk.ttps(b.invId), "withdrawn"],
    queryFn: () => api.get<TTPReportRow[]>(`/investigations/${b.invId}/ttp-reports${qs({ include_withdrawn: true })}`),
  });
  const [showWithdrawn, setShowWithdrawn] = useState(false);
  const edit = canEdit(b) && b.perms.can_report_ttp;
  const list = rows.data ?? [];
  const withdrawn = (withdrawnQ.data ?? []).filter((t) => t.status === "withdrawn");
  const status = queryStatus(rows, {
    errorTitle: "Could not load the TTP reports",
    isEmpty: !list.length,
    empty: (
      <Empty
        icon={<Crosshair size={20} />}
        title="No TTP reports yet"
        term="ttp_report"
        action={
          edit && (
            <Button size="sm" variant="primary" icon={<Crosshair size={13} />} onClick={b.reportAsTtp} kbd="⇧T">
              Report a technique
            </Button>
          )
        }
      >
        Select the events (Events tab) and cards (X or Ctrl+click) that show one technique, then Report a technique. The
        report fills itself from what you selected.
      </Empty>
    ),
  });
  return (
    <div className="pane-body">
      <div className="pane-toolbar">
        <span className="muted small grow">{countsLine(b.board.ttp_counts)}</span>
        {edit && (
          <Button size="sm" variant="primary" icon={<Plus size={13} />} onClick={b.reportAsTtp} kbd="⇧T">
            New TTP report
          </Button>
        )}
      </div>
      {status ?? (
        <ul className="ttp-rows">
          {list.map((t) => (
            <TTPRow key={t.id} t={t} />
          ))}
        </ul>
      )}
      {/* only the failure: the group stays hidden while it loads, as when there is none */}
      {withdrawnQ.isError && <QueryState query={withdrawnQ} errorTitle="Could not load the withdrawn TTP reports" />}
      {withdrawn.length > 0 && (
        <Withdrawn rows={withdrawn} open={showWithdrawn} onToggle={() => setShowWithdrawn((v) => !v)} />
      )}
    </div>
  );
}
