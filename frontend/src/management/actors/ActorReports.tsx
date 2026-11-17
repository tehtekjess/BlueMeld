import type { ReactElement } from "react";
import type { Version } from "@shared/types";
import { VersionLine } from "../VersionLine";

/** Space above the "Accepted" list when the "Awaiting your decision" list precedes it, in pixels. */
const LIST_GAP_PX = 14;

/** The actor's reports that reached Management: those awaiting a decision, then the accepted ones. */
export function ActorReports({ versions }: { versions: Version[] }): ReactElement {
  const pending = versions.filter((v) => v.state === "pending");
  const accepted = versions.filter((v) => v.state === "accepted");
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Reports</h3>
        <span className="badge">{versions.length}</span>
      </div>
      <div className="panel-pad">
        {versions.length === 0 ? (
          <div className="muted small">No reports attributed to this actor have reached you yet.</div>
        ) : (
          <>
            {pending.length > 0 && (
              <>
                <div className="section-title">Awaiting your decision</div>
                <CompactList versions={pending} />
              </>
            )}
            {accepted.length > 0 && (
              <>
                <div className="section-title" style={{ marginTop: pending.length ? LIST_GAP_PX : 0 }}>
                  Accepted
                </div>
                <CompactList versions={accepted} />
              </>
            )}
          </>
        )}
      </div>
    </section>
  );
}

function CompactList({ versions }: { versions: Version[] }): ReactElement {
  return (
    <ul className="mg-rows tight">
      {versions.map((v) => (
        <li key={v.id}>
          <VersionLine v={v} showActor={false} compact />
        </li>
      ))}
    </ul>
  );
}
