import type { ReactElement } from "react";
import { Download } from "lucide-react";
import { evidenceDownloadUrl } from "@shared/board/evidence";
import { EVIDENCE_TYPE_LABEL, bytes, fmtTime } from "@shared/format";
import type { Evidence } from "@shared/types";
import { cx } from "@shared/ui/cx";
import { Empty } from "@shared/ui/Empty";
import { VettedBadge } from "./VettedBadge";

/** How much of the SHA-256 is shown: enough to tell files apart at a glance. */
const HASH_PREFIX_CHARS = 20;

/** The investigation's evidence; only what the Intel lead released can be downloaded. */
export function LiveEvidence({ evidence }: { evidence: Evidence[] }): ReactElement {
  if (!evidence.length) return <Empty title="No evidence uploaded yet" />;
  return (
    <ul className="mg-evlist">
      {evidence.map((e) => (
        <li key={e.id} className={cx("panel", e.tombstoned && "tombstoned")}>
          <div className="grow">
            <div className="row-wrap">
              <b>{e.caption || e.filename || "Evidence"}</b>
              <span className="badge">{EVIDENCE_TYPE_LABEL[e.evidence_type] || e.evidence_type}</span>
              <VettedBadge vetted={!!e.vetted} />
              {e.tombstoned && <span className="badge badge-danger">tombstoned</span>}
            </div>
            <div className="muted tiny mono">
              sha256 {e.sha256.slice(0, HASH_PREFIX_CHARS)}… · {bytes(e.size)} · {fmtTime(e.created_at)}
            </div>
          </div>
          {e.released ? (
            <a className="btn btn-sm" href={evidenceDownloadUrl(e.id)}>
              <Download size={14} /> Download
            </a>
          ) : (
            <span className="muted small" title="The Intel lead releases evidence to Management with a report">
              not released
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}
