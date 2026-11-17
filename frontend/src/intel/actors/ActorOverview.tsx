import { useState, type Dispatch, type ReactElement, type SetStateAction } from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Shuffle } from "lucide-react";
import { fmtTime } from "@shared/format";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import { CompletenessMeter } from "@shared/ttp/CompletenessMeter";
import { TechniqueLabel } from "@shared/ttp/TechniqueLabel";
import { TtpKey } from "@shared/ttp/TtpKey";
import { TtpStatusPill } from "@shared/ttp/TtpStatusPill";
import type { ActorProfile, TTPReportRow } from "@shared/types";
import { useWorkspaces } from "../common/hooks";
import { ReattributeDialog } from "../common/ReattributeDialog";
import { ik } from "../keys";
import { SummaryView } from "./SummaryView";

/** An actor's summary and its live TTP reports, some of which can be moved to another actor. */
export function ActorOverview({ a }: { a: ActorProfile }): ReactElement {
  const { name: wsName } = useWorkspaces();
  const qc = useQueryClient();
  const rows = a.ttp_reports ?? [];
  const [picks, setPicked] = useState<Set<string>>(new Set());
  const [moving, setMoving] = useState(false);
  // a report that left this actor since it was picked (someone moved it) no longer counts as picked
  const picked = new Set(rows.filter((t) => picks.has(t.id)).map((t) => t.id));
  return (
    <div className="col" style={{ gap: 14 }}>
      <section className="panel panel-pad">
        <SummaryView s={a.summary} />
      </section>
      <section className="panel">
        <div className="panel-head">
          <h3>
            TTP reports <span className="badge">{rows.length}</span>
          </h3>
          <span className="muted small grow">
            Live reports attributed to this actor (and actors merged into it), by first seen
          </span>
          {rows.length > 0 && (
            <Button
              size="sm"
              icon={<Shuffle size={13} />}
              disabled={!picked.size}
              onClick={() => setMoving(true)}
              title="Some of these belong to another actor"
            >
              Move {picked.size || ""} to another actor…
            </Button>
          )}
        </div>
        {rows.length ? (
          <ReportsTable rows={rows} wsName={wsName} picked={picked} onPick={setPicked} />
        ) : (
          <Empty title="No TTP reports attributed yet" />
        )}
      </section>
      {moving && (
        <ReattributeDialog
          reports={rows
            .filter((t) => picked.has(t.id))
            .map((t) => ({ id: t.id, key: t.key, status: t.status, threat_actor: t.threat_actor ?? a }))}
          onClose={() => setMoving(false)}
          onDone={() => {
            setPicked(new Set());
            void qc.invalidateQueries({ queryKey: ik.actor(a.id) });
          }}
        />
      )}
    </div>
  );
}

interface ReportsTableProps {
  rows: TTPReportRow[];
  wsName: (id: string) => string;
  picked: Set<string>;
  onPick: Dispatch<SetStateAction<Set<string>>>;
}

/** The reports with a checkbox each; withdrawn reports can't be picked. */
function ReportsTable({ rows, wsName, picked, onPick }: ReportsTableProps): ReactElement {
  const movable = rows.filter((t) => t.status !== "withdrawn");
  const all = movable.length > 0 && movable.every((t) => picked.has(t.id));
  const toggle = (id: string) =>
    onPick((s) => (s.has(id) ? new Set([...s].filter((x) => x !== id)) : new Set([...s, id])));
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th style={{ width: 28 }}>
              <input
                type="checkbox"
                checked={all}
                onChange={() => onPick(all ? new Set() : new Set(movable.map((t) => t.id)))}
                aria-label="Select every report"
              />
            </th>
            <th>Report</th>
            <th>Technique</th>
            <th>Status</th>
            <th>Workspace</th>
            <th>First seen</th>
            <th>Completeness</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((t) => (
            <tr key={t.id} className={picked.has(t.id) ? "row-picked" : undefined}>
              <td>
                <input
                  type="checkbox"
                  checked={picked.has(t.id)}
                  disabled={t.status === "withdrawn"}
                  onChange={() => toggle(t.id)}
                  aria-label={`Select ${t.key}`}
                />
              </td>
              <td style={{ minWidth: 220 }}>
                <Link to={`/t/${t.id}`} className="row" style={{ gap: 6 }}>
                  <TtpKey k={t.key} />{" "}
                  <span className="ellipsis" style={{ maxWidth: 300 }}>
                    {t.title}
                  </span>
                </Link>
              </td>
              <td>
                <TechniqueLabel attackId={t.attack_id} name={t.technique_name} tactic={t.tactic} />
              </td>
              <td className="nowrap">{t.status_label ? <TtpStatusPill status={t.status_label} /> : t.status}</td>
              <td className="nowrap">{wsName(t.workspace_id)}</td>
              <td className="nowrap small">{fmtTime(t.first_seen)}</td>
              <td>{t.completeness && <CompletenessMeter c={t.completeness} compact />}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
