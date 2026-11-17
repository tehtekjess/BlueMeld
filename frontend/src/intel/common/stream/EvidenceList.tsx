import type { ReactElement } from "react";
import { bytes, EVIDENCE_TYPE_LABEL, fmtTime } from "@shared/format";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { queryFailed } from "@shared/ui/QueryState";
import { Loading } from "@shared/ui/Loading";
import { evidenceDownloadUrl, evidenceUrl } from "@shared/board/evidence";
import type { Evidence } from "@shared/types";
import { useBoardEvidence } from "./data";

/** Characters of a pasted excerpt shown in the list. */
const EXCERPT_CHARS = 400;
/** Leading hex digits of the SHA-256 shown. */
const SHA_SHOWN_CHARS = 16;

/** A board's evidence, read-only: thumbnails, excerpts and download links. */
export function EvidenceList({ invId }: { invId: string }): ReactElement {
  const ev = useBoardEvidence(invId);
  if (queryFailed(ev))
    return <LoadError error={ev.error} onRetry={() => ev.refetch()} title="Could not load the evidence" />;
  if (ev.isLoading) return <Loading />;
  const rows = ev.data ?? [];
  if (!rows.length) return <Empty title="No evidence" />;
  return (
    <ul className="rview-evidence">
      {rows.map((e) => (
        <EvidenceItem key={e.id} e={e} />
      ))}
    </ul>
  );
}

function EvidenceItem({ e }: { e: Evidence }): ReactElement {
  return (
    <li className={e.tombstoned ? "tombstoned" : ""}>
      {e.kind === "image" && !e.tombstoned ? (
        <a href={evidenceUrl(e.id)} target="_blank" rel="noreferrer">
          <img src={evidenceUrl(e.id)} alt={e.caption || ""} className="rview-thumb" />
        </a>
      ) : null}
      <div className="grow" style={{ minWidth: 0 }}>
        <div>
          {evidenceTitle(e)} <span className="badge">{EVIDENCE_TYPE_LABEL[e.evidence_type] || e.evidence_type}</span>
          {e.management_visible && (
            <span className="badge badge-info" style={{ marginLeft: 4 }}>
              management-visible
            </span>
          )}
        </div>
        {e.text && <pre className="card-pre small rview-ev-text">{e.text.slice(0, EXCERPT_CHARS)}</pre>}
        <EvidenceMeta e={e} />
      </div>
      {!e.tombstoned && e.kind !== "image" && (
        <a className="btn btn-sm" href={evidenceDownloadUrl(e.id)}>
          Download
        </a>
      )}
    </li>
  );
}

/** Hash, size, uploader and time. */
function EvidenceMeta({ e }: { e: Evidence }): ReactElement {
  return (
    <div className="muted tiny mono">
      sha256 {e.sha256.slice(0, SHA_SHOWN_CHARS)}… · {bytes(e.size)} · {e.uploaded_by_name || ""}{" "}
      {fmtTime(e.created_at)}
      {e.tombstoned && " · tombstoned"}
    </div>
  );
}

function evidenceTitle(e: Evidence): string {
  return e.caption || e.filename || (e.kind === "text" ? "Pasted excerpt" : e.id);
}
