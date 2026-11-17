import { useEffect, useState, type ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { RotateCcw, X } from "lucide-react";
import { api, ApiError, errorText, HTTP_STATUS } from "@shared/api";
import { ago } from "@shared/format";
import { toast, toastError } from "@shared/toast";
import { Button } from "@shared/ui/Button";
import { cx } from "@shared/ui/cx";
import { Spinner } from "@shared/ui/Spinner";
import { useCloudDiagramWarning } from "@shared/map/cloudDiagram";
import { ik } from "../keys";
import { useUpload } from "./data";
import { isWorking, type UploadRow, type UploadState } from "./proposal";

const UPLOAD_STATE_LABEL: Readonly<Record<UploadState, string>> = {
  uploaded: "uploaded",
  processing: "reading",
  proposal_ready: "ready to review",
  accepted: "accepted",
  discarded: "discarded",
  failed: "failed",
};

const UPLOAD_STATE_BADGE: Readonly<Partial<Record<UploadState, string>>> = {
  proposal_ready: "badge-accent",
  failed: "badge-danger",
  accepted: "badge-ok",
};

interface PendingUploadsProps {
  ids: string[];
  onReview: (id: string) => void;
  /** Drop the upload from the list; must be stable (the rows call it from an effect). */
  onForget: (id: string) => void;
}

/** The diagram uploads whose proposal waits for the Intel cell, with their reading state. */
export function PendingUploads({ ids, onReview, onForget }: PendingUploadsProps): ReactElement {
  return (
    <section className="panel cop-uploads">
      <div className="panel-head">
        <h3>Diagram uploads</h3>
        <span className="muted small">Proposals wait here until you accept or discard them</span>
      </div>
      <ul className="intel-list">
        {ids.map((id) => (
          <PendingUpload key={id} id={id} onReview={() => onReview(id)} onForget={onForget} />
        ))}
      </ul>
    </section>
  );
}

interface PendingUploadProps {
  id: string;
  onReview: () => void;
  onForget: (id: string) => void;
}

function PendingUpload({ id, onReview, onForget }: PendingUploadProps): ReactElement {
  const qc = useQueryClient();
  const q = useUpload(id);
  const [busy, setBusy] = useState(false);
  // reading a diagram again sends it to the model again: under a cloud policy the person agrees first
  const warning = useCloudDiagramWarning();
  const u = q.data;
  const gone = q.error instanceof ApiError && q.error.status === HTTP_STATUS.notFound;
  // Accepted, discarded, or deleted uploads need nothing more from the Intel cell.
  const finished = gone || u?.status === "accepted" || u?.status === "discarded";
  useEffect(() => {
    if (finished) onForget(id);
  }, [finished, id, onForget]);
  if (q.isLoading) {
    return (
      <li>
        <Spinner size={14} /> <span className="muted small">Loading upload…</span>
      </li>
    );
  }
  if (!u) {
    return (
      <li>
        <span className="grow small">Could not load an upload: {errorText(q.error)}</span>
        <Button size="sm" busy={q.isFetching} onClick={() => void q.refetch()}>
          Try again
        </Button>
        <Button
          size="sm"
          variant="ghost"
          icon={<X size={13} />}
          aria-label="Forget this upload"
          onClick={() => onForget(id)}
        />
      </li>
    );
  }
  const retry = async () => {
    setBusy(true);
    try {
      const r = await api.post<UploadRow>(`/environment/uploads/${id}/build-map`);
      qc.setQueryData(ik.copUpload(id), r);
      if (r.status === "failed") toast(r.error || "The diagram could not be read", { error: true });
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className="cop-upload">
      <UploadSummary u={u} />
      {u.status === "proposal_ready" && (
        <Button size="sm" variant="primary" onClick={onReview}>
          Review
        </Button>
      )}
      {u.status === "failed" && (
        <Button size="sm" icon={<RotateCcw size={13} />} busy={busy} onClick={() => void warning.guard(true, retry)}>
          Try again
        </Button>
      )}
      {warning.dialog}
      <Button
        size="sm"
        variant="ghost"
        icon={<X size={13} />}
        aria-label="Remove from this list"
        title="Remove from this list (the upload is kept)"
        onClick={() => onForget(id)}
      />
    </li>
  );
}

function UploadSummary({ u }: { u: UploadRow }): ReactElement {
  return (
    <div className="grow" style={{ minWidth: 0 }}>
      <div className="row-wrap" style={{ gap: 6 }}>
        <b className="ellipsis">{u.filename}</b>
        <UploadStateBadge status={u.status} />
        <span className="muted small">uploaded {ago(u.created_at)}</span>
      </div>
      {u.status === "failed" && u.error && <div className="small danger-text">{u.error}</div>}
      {u.status === "proposal_ready" && <div className="small muted">{u.proposal_summary || "Proposal ready"}</div>}
      {isWorking(u.status) && (
        <div className="small muted">The map agent is reading the diagram; this page checks every few seconds.</div>
      )}
    </div>
  );
}

function UploadStateBadge({ status }: { status: UploadState }): ReactElement {
  return (
    <span className={cx("badge", UPLOAD_STATE_BADGE[status])}>
      {isWorking(status) && <Spinner size={10} />} {UPLOAD_STATE_LABEL[status] || status}
    </span>
  );
}
