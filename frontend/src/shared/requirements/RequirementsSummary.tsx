import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { useLabels } from "@shared/auth";
import { ago } from "@shared/format";
import type { Requirement } from "@shared/types";
import { QueryState } from "@shared/ui/QueryState";
import { useRequirements } from "./data";
import { confidenceLabel, noIncidentAnswer, statusBadge, statusLabel } from "./words";
import "./requirements.css";

/** The top of Management's dashboard: what it needs to know, in order, each with its current answer, how sure the
 * Intel cell is, and how long ago it answered (SPEC 2.19). Closed requirements are left out. */
export function RequirementsSummary({ listKey }: { listKey: readonly string[] }): ReactElement {
  const q = useRequirements(listKey);
  const live = (q.data ?? []).filter((r) => r.status !== "closed");
  return (
    <section className="panel req-summary" aria-labelledby="req-summary-title">
      <div className="panel-head">
        <h3 id="req-summary-title">What we need to know</h3>
        <Link to="/requirements" className="small">
          {q.data?.length ? "Manage the requirements" : "Add requirements"}
        </Link>
      </div>
      {!q.data ? (
        <div className="panel-pad">
          <QueryState query={q} errorTitle="Could not load the requirements" />
        </div>
      ) : (
        <SummaryList live={live} closed={q.data.length - live.length} />
      )}
    </section>
  );
}

/** The open and answered requirements, numbered; with none, what they are for (or that every one is closed). */
function SummaryList({ live, closed }: { live: readonly Requirement[]; closed: number }): ReactElement {
  const teamsWord = (useLabels().workspaces || "teams").toLowerCase();
  if (!live.length && closed) return <div className="panel-pad small muted">Every requirement is closed.</div>;
  if (!live.length)
    return (
      <div className="panel-pad small muted">
        No requirements yet. Add the few questions your decisions hang on, such as "Is data leaving the network?", and
        the answers will show here.
      </div>
    );
  return (
    <ol className="req-list req-list-compact">
      {live.map((r, i) => (
        <li key={r.id} className="req-row">
          <div className="req-main">
            <span className="req-n">{i + 1}</span>
            <div className="req-body">
              <div className="req-top">
                <span className="req-text">{r.text}</span>
                <span className={statusBadge(r.status)}>{statusLabel(r)}</span>
              </div>
              {r.answer ? (
                <div className="req-answer">
                  <div>{r.answer.text}</div>
                  <div className="small muted">
                    {confidenceLabel(r.answer.confidence)} · answered {ago(r.answer.at)}
                  </div>
                </div>
              ) : (
                <div className="small muted">{noIncidentAnswer(r.teams_answered, teamsWord)}</div>
              )}
            </div>
          </div>
        </li>
      ))}
    </ol>
  );
}
