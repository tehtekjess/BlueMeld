import type { ReactElement } from "react";
import type { Evidence } from "@shared/types";
import { evidenceThumb } from "../data";

/** How much of the SHA-256 is shown: enough to tell files apart at a glance. */
const HASH_PREFIX_CHARS = 16;

/** The evidence attached to an action request: images inline, text in full, other files as links. */
export function ArEvidence({ evidence }: { evidence: Evidence[] }): ReactElement {
  return (
    <ul className="mg-ar-evidence">
      {evidence.map((e) => (
        <li key={e.id}>
          <div className="small">
            <b>{e.caption || e.filename || "Evidence"}</b>{" "}
            <span className="muted mono tiny">sha256 {e.sha256.slice(0, HASH_PREFIX_CHARS)}…</span>
          </div>
          <EvidenceBody e={e} />
        </li>
      ))}
    </ul>
  );
}

function EvidenceBody({ e }: { e: Evidence }): ReactElement {
  if (e.tombstoned) return <div className="muted small">Tombstoned</div>;
  if (e.kind === "image") return <img className="mg-ar-img" src={evidenceThumb(e.id)} alt={e.caption || "evidence"} />;
  if (e.text) return <pre className="card-pre">{e.text}</pre>;
  return (
    <a className="small" href={`/v1/evidence/${e.id}/download`}>
      Download {e.filename}
    </a>
  );
}
