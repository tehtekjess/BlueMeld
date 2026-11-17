import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { BookOpen, Check } from "lucide-react";
import { useLabels } from "@shared/auth";
import { fmtTime, plural } from "@shared/format";
import type { BriefVersion } from "@shared/types";
import { cx } from "@shared/ui/cx";
import { Tlp } from "@shared/ui/Tlp";
import { MovedFromBrief } from "../MovedFromBrief";

interface BriefHistoryProps {
  briefs: BriefVersion[];
  /** What this user acknowledged ("brief:<id>" keys); undefined while loading. */
  acks: Set<string> | undefined;
}

/** The actor's published briefs, newest first, each with whether this user acknowledged it. */
export function BriefHistory({ briefs, acks }: BriefHistoryProps): ReactElement {
  const labels = useLabels();
  const latest = briefs[0];
  return (
    <div className="panel">
      <div className="panel-head">
        <BookOpen size={16} className="muted" />
        <h3>Published briefs</h3>
      </div>
      {briefs.length === 0 ? (
        <div className="panel-pad muted small">
          The {labels.intel_cell || "Intel cell"} has not published a brief on this actor yet.
        </div>
      ) : (
        <ol className="mg-history">
          {briefs.map((b) => (
            <li key={b.id} className={cx(b.id === latest?.id && "current")}>
              <Link to={`/briefs/${b.id}`}>
                <div className="row-wrap">
                  <b>Brief v{b.number}</b>
                  <Tlp tlp={b.tlp} />
                  <AckBadge acks={acks} briefId={b.id} />
                </div>
                <div className="tiny muted">
                  {fmtTime(b.published_at)}
                  {b.published_by_name ? ` · ${b.published_by_name}` : ""} · {plural(b.report_count, "report")}
                </div>
                {b.change_note && <div className="small">{b.change_note}</div>}
                <MovedFromBrief b={b} />
              </Link>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** Acknowledged or not; nothing until the acknowledgements have loaded. */
function AckBadge({ acks, briefId }: { acks: Set<string> | undefined; briefId: string }): ReactElement | null {
  if (!acks) return null;
  if (acks.has(`brief:${briefId}`))
    return (
      <span className="badge badge-ok">
        <Check size={11} /> acknowledged
      </span>
    );
  return <span className="badge badge-warn">not acknowledged</span>;
}
