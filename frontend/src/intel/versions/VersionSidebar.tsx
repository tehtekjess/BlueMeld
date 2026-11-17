import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { useLabels } from "@shared/auth";
import { fmtTime } from "@shared/format";
import { CardView } from "@shared/board/CardView";
import type { VersionDetail } from "@shared/types";
import { VersionState } from "../common/VersionState";

/** The version page's side column: this version's facts, the report's version history, and
 * Management's comments. */
export function VersionSidebar({ v }: { v: VersionDetail }): ReactElement {
  return (
    <aside className="col" style={{ gap: 12, minWidth: 0 }}>
      <div className="panel panel-pad">
        <div className="section-title">This version</div>
        <VersionFacts v={v} />
      </div>
      <div className="panel panel-pad">
        <div className="section-title">History</div>
        <ul className="plain-list">
          {v.history.map((h) => (
            <li key={h.id} className="row small" style={{ gap: 6 }}>
              {h.id === v.id ? <b>v{h.number}</b> : <Link to={`/versions/${h.id}`}>v{h.number}</Link>}
              <VersionState state={h.state} />
              <span className="muted">{fmtTime(h.created_at)}</span>
            </li>
          ))}
        </ul>
      </div>
      <VersionComments v={v} />
    </aside>
  );
}

function VersionFacts({ v }: { v: VersionDetail }): ReactElement {
  return (
    <dl className="kv">
      <dt>Change note</dt>
      <dd>{v.change_note || "—"}</dd>
      <dt>Report status</dt>
      <dd>{v.ttp_status ? v.ttp_status.replace(/_/g, " ") : "—"}</dd>
      {v.accepted_at && (
        <>
          <dt>Accepted</dt>
          <dd>
            {fmtTime(v.accepted_at)} {v.accepted_by_name && `by ${v.accepted_by_name}`}
          </dd>
        </>
      )}
      {v.returned_at && (
        <>
          <dt>Returned</dt>
          <dd>
            {fmtTime(v.returned_at)}
            {v.return_feedback && <div>{v.return_feedback}</div>}
            {v.return_questions.length > 0 && (
              <ol className="sys-questions">
                {v.return_questions.map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ol>
            )}
          </dd>
        </>
      )}
      {v.recalled_at && (
        <>
          <dt>Recalled</dt>
          <dd>
            {fmtTime(v.recalled_at)}: {v.recall_reason}
          </dd>
        </>
      )}
    </dl>
  );
}

function VersionComments({ v }: { v: VersionDetail }): ReactElement {
  const labels = useLabels();
  return (
    <div className="panel panel-pad">
      <div className="section-title">
        {labels.management} comments ({v.comments.length})
      </div>
      {v.comments.length ? (
        <div className="col" style={{ gap: 8, marginTop: 6 }}>
          {v.comments.map((c) => (
            <CardView key={c.id} card={c} labels={labels} chipsDisabled />
          ))}
        </div>
      ) : (
        <div className="muted small">No comments on this version.</div>
      )}
    </div>
  );
}
