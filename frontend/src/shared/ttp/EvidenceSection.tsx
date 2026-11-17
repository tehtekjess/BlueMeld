// The report's evidence: numbered (E1, E2, …) as the events cite it, with its hash and a download.
import type { ReactElement } from "react";
import { ShieldCheck } from "lucide-react";
import type { Evidence } from "../types";
import { bytes, EVIDENCE_TYPE_LABEL, fmtTime } from "../format";
import { evidenceUrl } from "../board/evidence";
import { Missing } from "./Missing";
import { RSection } from "./RSection";
import type { TtpSectionProps } from "./sections";

/** How much of a pasted excerpt the view shows. */
const EXCERPT_CHARS = 600;
/** How much of the SHA-256 the view shows. */
const HASH_PREFIX_CHARS = 20;

type ItemProps = Pick<TtpSectionProps, "mgmt" | "evIndex"> & { e: Evidence; href: string | null };

/** "Evidence" (Management: "Supporting evidence"), or a note when there is none. */
export function EvidenceSection({ ttp, mgmt, extra, evIndex, href }: TtpSectionProps): ReactElement {
  return (
    <RSection title={mgmt ? "Supporting evidence" : "Evidence"} count={ttp.evidence.length} extra={extra}>
      {ttp.evidence.length ? (
        <ul className="rview-evidence">
          {ttp.evidence.map((e) => (
            <EvidenceItem key={e.id} e={e} href={href(e)} mgmt={mgmt} evIndex={evIndex} />
          ))}
        </ul>
      ) : (
        <Missing text={mgmt ? "No evidence was released with this report." : undefined} />
      )}
    </RSection>
  );
}

function EvidenceItem({ e, href, mgmt, evIndex }: ItemProps): ReactElement {
  return (
    <li className={e.tombstoned ? "tombstoned" : ""}>
      <span className="ev-ref">E{evIndex.get(e.id)}</span>
      {e.kind === "image" && href && !e.tombstoned ? (
        <a href={evidenceUrl(e.id)} target="_blank" rel="noreferrer">
          <img src={evidenceUrl(e.id)} alt={e.caption || ""} className="rview-thumb" />
        </a>
      ) : null}
      <div className="grow">
        <div>
          {evidenceTitle(e)} <span className="badge">{EVIDENCE_TYPE_LABEL[e.evidence_type] || e.evidence_type}</span>
        </div>
        {!mgmt && e.text && <pre className="card-pre small rview-ev-text">{e.text.slice(0, EXCERPT_CHARS)}</pre>}
        <EvidenceMeta e={e} mgmt={mgmt} />
      </div>
      <EvidenceAction e={e} href={href} mgmt={mgmt} />
    </li>
  );
}

function evidenceTitle(e: Evidence): string {
  return e.caption || e.filename || (e.kind === "text" ? "Pasted excerpt" : e.id);
}

/** Hash, size, who uploaded it and when, and whether Management can see it. */
function EvidenceMeta({ e, mgmt }: { e: Evidence; mgmt: boolean }): ReactElement {
  return (
    <div className="muted tiny mono">
      <ShieldCheck size={11} /> sha256 {e.sha256.slice(0, HASH_PREFIX_CHARS)}… · {bytes(e.size)} ·{" "}
      {e.uploaded_by_name || ""} {fmtTime(e.created_at)}
      {e.tombstoned && " · tombstoned"}
      {!mgmt && e.management_visible && (
        <span className="badge badge-info" style={{ marginLeft: 6 }}>
          management-visible
        </span>
      )}
    </div>
  );
}

/** Download for a file or excerpt; Management sees "not released" for evidence it cannot open. */
function EvidenceAction({ e, href, mgmt }: { e: Evidence; href: string | null; mgmt: boolean }): ReactElement | null {
  if (href && e.kind !== "image")
    return (
      <a className="btn btn-sm" href={href}>
        Download
      </a>
    );
  if (mgmt && !href) return <span className="muted small">not released</span>;
  return null;
}
