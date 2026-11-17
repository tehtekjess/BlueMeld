import type { ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Pause, Play } from "lucide-react";
import { fmtTime } from "@shared/format";
import { toast } from "@shared/toast";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { queryFailed } from "@shared/ui/QueryState";
import { Loading } from "@shared/ui/Loading";
import { useSubmit } from "@shared/ui/useSubmit";
import { ik } from "../keys";
import { setCoachPaused, useCoachControls, type CoachControlsData } from "./data";

/** The coach's state, a pause switch for every workspace (busy until the new state shows), and its output
 * guard's hits. */
export function CoachControls(): ReactElement {
  const qc = useQueryClient();
  const q = useCoachControls();
  const { submit: togglePause, busy } = useSubmit(async (wasPaused: boolean) => {
    await setCoachPaused({ paused: !wasPaused });
    toast(wasPaused ? "Coach resumed" : "Coach paused for every workspace");
    // stay busy until the button shows the new state, so a stale "Pause coach" can't send the same switch again
    await qc.invalidateQueries({ queryKey: ik.coachControls });
  });
  if (queryFailed(q))
    return <LoadError error={q.error} onRetry={() => q.refetch()} title="Could not load the coach controls" />;
  if (!q.data) return <Loading />;
  const d = q.data;
  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="panel panel-pad row-wrap" style={{ gap: 18 }}>
        <div>
          <div className="section-title">Coach</div>
          <div style={{ fontWeight: 650, marginTop: 4 }}>{d.paused ? "Paused" : "Running"}</div>
        </div>
        <div>
          <div className="section-title">Mode</div>
          <div style={{ marginTop: 4 }}>{d.mode}</div>
        </div>
        <div>
          <div className="section-title">Model policy</div>
          <div style={{ marginTop: 4 }}>{d.model_policy === "off" ? "off (question bank only)" : d.model_policy}</div>
        </div>
        <div className="row-wrap">
          {Object.entries(d.by_status).map(([k, v]) => (
            <span key={k} className="badge">
              {k}: {v}
            </span>
          ))}
        </div>
        <span className="spacer" />
        <Button
          variant={d.paused ? "primary" : "default"}
          icon={d.paused ? <Play size={14} /> : <Pause size={14} />}
          busy={busy}
          onClick={() => togglePause(d.paused)}
        >
          {d.paused ? "Resume coach" : "Pause coach"}
        </Button>
      </div>
      <GuardHits hits={d.guard_hits} />
    </div>
  );
}

/** The output guard's recent hits, as the API lists them. */
function GuardHits({ hits }: { hits: CoachControlsData["guard_hits"] }): ReactElement {
  return (
    <div className="panel">
      <div className="panel-head">
        <h3>Output guard hits</h3>
        <span className="muted small">Mode and coach configuration are set by an admin</span>
      </div>
      {hits.length ? (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>When</th>
                <th>Trigger</th>
                <th>Mode</th>
                <th>Result</th>
                <th>Hits</th>
              </tr>
            </thead>
            <tbody>
              {hits.map((g, i) => (
                <tr key={i}>
                  <td className="nowrap small">{fmtTime(g.at)}</td>
                  <td>{g.trigger}</td>
                  <td>{g.mode}</td>
                  <td>
                    <span className={`badge ${g.status === "redacted" ? "badge-warn" : ""}`}>{g.status}</span>
                  </td>
                  <td className="small">
                    {g.hits.map((h, j) => (
                      <div key={j}>
                        <b>{h.rule}</b> {h.detail && <span className="muted">({h.detail})</span>}{" "}
                        {h.match && <span className="mono">{h.match}</span>}
                      </div>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty title="No guard hits recorded" />
      )}
    </div>
  );
}
