import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { BookOpen, PlayCircle } from "lucide-react";
import { useLabels } from "@shared/auth";
import type { ActorProfile } from "@shared/types";

interface ActorLeadProps {
  a: ActorProfile;
  /** Whether any report reached Management: without one there is nothing to replay. */
  canReplay: boolean;
  onReplay: () => void;
}

/** The latest brief (or the Intel cell's working notes) and the replay button. */
export function ActorLead({ a, canReplay, onReplay }: ActorLeadProps): ReactElement {
  const latest = a.brief_versions[0];
  return (
    <section className="panel mg-leadpanel">
      <LeadText a={a} />
      {latest && (
        <Link to={`/briefs/${latest.id}`} className="btn">
          <BookOpen size={15} /> Read brief v{latest.number}
        </Link>
      )}
      <button type="button" className="mg-replay-btn" onClick={onReplay} disabled={!canReplay}>
        <PlayCircle size={30} />
        <span>
          <b>Replay this actor's activity</b>
          <span className="small">
            {canReplay ? "Every accepted report, in order, on the network where it happened" : "Nothing to replay yet"}
          </span>
        </span>
      </button>
    </section>
  );
}

function LeadText({ a }: { a: ActorProfile }): ReactElement | null {
  const labels = useLabels();
  const latest = a.brief_versions[0];
  if (latest)
    return (
      <>
        <div className="section-title">Latest brief (v{latest.number})</div>
        <p className="small muted">Open the brief to read it in full and acknowledge it.</p>
      </>
    );
  if (!a.brief?.text) return null;
  return (
    <>
      <div className="section-title">Working notes from the {labels.intel_cell || "Intel cell"}</div>
      <p className="mg-brief-text">{a.brief.text}</p>
      <p className="tiny muted">Not yet published; may change.</p>
    </>
  );
}
