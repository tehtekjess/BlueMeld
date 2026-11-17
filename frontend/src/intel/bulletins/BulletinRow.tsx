import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { CalendarClock } from "lucide-react";
import { useLabels } from "@shared/auth";
import { ago, fmtTime } from "@shared/format";
import { Tlp } from "@shared/ui/Tlp";
import type { Bulletin } from "@shared/types";

/** One bulletin in the list: title, marking, a preview, what it carries, and when. */
export function BulletinRow({ b }: { b: Bulletin }): ReactElement {
  const labels = useLabels();
  const audience = b.all_workspaces
    ? `all ${labels.workspaces.toLowerCase()}`
    : `${b.workspace_ids?.length ?? 0} ${labels.workspaces.toLowerCase()}`;
  return (
    <Link to={`/bulletins/${b.id}`} className="panel bul-row">
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="row-wrap">
          <b>{b.title}</b>
          <Tlp tlp={b.tlp} />
          {b.created_by_name && <span className="muted small">by {b.created_by_name}</span>}
        </div>
        <div className="muted small ellipsis">{b.what_to_look_for || b.body || "No text yet"}</div>
        <div className="row-wrap small muted" style={{ marginTop: 4 }}>
          <span>{b.technique_ids.length} techniques</span>·<span>{b.indicators.length} indicators</span>·
          <span>{audience}</span>
        </div>
      </div>
      <div className="small muted nowrap" style={{ textAlign: "right" }}>
        {b.status === "published" && <>Published {ago(b.published_at)}</>}
        {b.status === "scheduled" && (
          <>
            <CalendarClock size={12} /> {fmtTime(b.scheduled_for)}
          </>
        )}
        {b.status === "draft" && <>Created {ago(b.created_at)}</>}
      </div>
    </Link>
  );
}
