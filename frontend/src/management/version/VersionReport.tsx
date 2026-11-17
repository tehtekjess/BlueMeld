import type { ReactElement } from "react";
import { useNavigate } from "react-router-dom";
import { PlayCircle } from "lucide-react";
import { evidenceDownloadUrl } from "@shared/board/evidence";
import { TTPView } from "@shared/ttp/TTPView";
import type { Evidence, VersionDetail } from "@shared/types";

// Management snapshots already carry only released evidence; tombstoned items stay listed without a link.
const evidenceHref = (e: Evidence): string | null =>
  e.tombstoned || !e.management_visible ? null : evidenceDownloadUrl(e.id);

/** What happened (the management summary and a replay button), then the report itself. */
export function VersionReport({ v, onReplay }: { v: VersionDetail; onReplay: () => void }): ReactElement {
  const nav = useNavigate();
  return (
    <>
      <section className="panel mg-leadpanel">
        <div className="section-title">What happened</div>
        {v.management_text ? (
          <p className="mg-lead">{v.management_text}</p>
        ) : (
          <p className="muted">No summary was written for this version.</p>
        )}
        <button type="button" className="mg-replay-btn" onClick={onReplay}>
          <PlayCircle size={30} />
          <span>
            <b>Replay in context</b>
            <span className="small">
              {v.event_count} event{v.event_count === 1 ? "" : "s"} on the team's network map, step by step
            </span>
          </span>
        </button>
      </section>
      <div className="panel panel-pad mg-report">
        <TTPView
          ttp={v.snapshot}
          audience="management"
          hide={["summary"]}
          evidenceHref={evidenceHref}
          onActor={(aid) => nav(`/actors/${aid}`)}
          onInvestigation={(iid) =>
            v.investigations.some((i) => i.id === iid) ? nav(`/i/${iid}?v=${v.id}`) : undefined
          }
        />
      </div>
    </>
  );
}
