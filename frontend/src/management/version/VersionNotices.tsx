import type { ReactElement } from "react";
import { Shuffle } from "lucide-react";
import { useLabels } from "@shared/auth";
import { fmtTime } from "@shared/format";
import type { VersionDetail } from "@shared/types";

/** Callouts above a version: moved to another actor, recalled, or returned to the team. */
export function VersionNotices({ v }: { v: VersionDetail }): ReactElement {
  const labels = useLabels();
  const intel = labels.intel_cell || "Intel cell";
  return (
    <>
      {v.reattributed_from && v.threat_actor && (
        <Reattributed v={v} from={v.reattributed_from.name} to={v.threat_actor.name} intel={intel} />
      )}
      {v.state === "recalled" && (
        <div className="callout callout-danger">
          <div>
            <b>Recalled by the {intel} for correction.</b>
            {v.recall_reason && <div>{v.recall_reason}</div>}
          </div>
        </div>
      )}
      {v.returned_at && <Returned v={v} at={v.returned_at} />}
    </>
  );
}

interface ReattributedProps {
  v: VersionDetail;
  from: string;
  to: string;
  intel: string;
}

function Reattributed({ v, from, to, intel }: ReattributedProps): ReactElement {
  return (
    <div className="callout callout-info">
      <Shuffle size={16} />
      <div>
        <b>
          The {intel} moved this report from {from} to {to}.
        </b>
        <div>
          {v.state === "pending"
            ? "Accepting it moves the report to the new actor; returning it keeps the earlier version where it was."
            : "The earlier version stays in the history below."}
          {v.change_note && (
            <div className="muted">{v.change_note.replace(/^Re-attributed from [^:]+: /, "Why: ")}</div>
          )}
        </div>
      </div>
    </div>
  );
}

function Returned({ v, at }: { v: VersionDetail; at: string }): ReactElement {
  return (
    <div className="callout callout-warn">
      <div>
        <b>{v.state === "accepted" ? "More information was requested" : "Returned to the team"}</b> {fmtTime(at)}
        {v.return_feedback && <div>{v.return_feedback}</div>}
        {v.return_questions.length > 0 && (
          <ol className="mg-qlist">
            {v.return_questions.map((q, i) => (
              <li key={i}>{q}</li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
