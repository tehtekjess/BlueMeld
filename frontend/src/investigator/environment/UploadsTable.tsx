// The Environment page's uploads: diagrams and systems lists, and what became of each.
import type { ReactElement } from "react";
import { Wand2 } from "lucide-react";
import { api } from "@shared/api";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import { useSubmit } from "@shared/ui/useSubmit";
import { toast } from "@shared/toast";
import { ago, bytes } from "@shared/format";
import { useCloudDiagramWarning } from "@shared/map/cloudDiagram";
import type { EnvUpload, UploadStatus } from "./types";

/** The status badge's tone; other statuses are plain. */
const STATUS_BADGE: Partial<Record<UploadStatus, string>> = {
  accepted: "badge-ok",
  failed: "badge-danger",
  proposal_ready: "badge-accent",
};
/** Statuses the map can be (re)built from. */
const BUILDABLE: UploadStatus[] = ["uploaded", "failed", "discarded"];

export interface UploadsTableProps {
  uploads: EnvUpload[];
  /** Open the review of an upload's proposal. */
  onReview: (id: string) => void;
  /** Reload the environment (an upload's status changed); settles once it has reloaded. */
  refresh: () => Promise<void>;
}

/** Every upload with its status; a ready proposal opens its review, others can build a map. */
export function UploadsTable({ uploads, onReview, refresh }: UploadsTableProps): ReactElement {
  if (!uploads.length)
    return (
      <Empty title="No uploads yet">
        Upload a network diagram (PNG, JPG, PDF) or a systems list (CSV). Nothing enters the map until you review it.
      </Empty>
    );
  return (
    <table className="table">
      <thead>
        <tr>
          <th>File</th>
          <th>Kind</th>
          <th>Status</th>
          <th>Uploaded</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {uploads.map((u) => (
          <tr key={u.id}>
            <td>
              {u.filename} <span className="muted small">{bytes(u.size)}</span>
              {u.target === "organization_map" && (
                <span className="badge badge-info" style={{ marginLeft: 6 }}>
                  organization map
                </span>
              )}
            </td>
            <td>{u.kind === "diagram" ? "Diagram" : "Systems list"}</td>
            <td>
              <span className={`badge ${STATUS_BADGE[u.status] ?? ""}`}>{u.status.replace("_", " ")}</span>
              {u.proposal_summary && <div className="small muted">{u.proposal_summary}</div>}
              {u.error && (
                <div className="small" style={{ color: "var(--danger)" }}>
                  {u.error}
                </div>
              )}
            </td>
            <td className="muted small">{ago(u.created_at)}</td>
            <td className="nowrap">
              <UploadAction u={u} onReview={onReview} refresh={refresh} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Ask the map agent (or the CSV reader) for a proposal from an upload. */
async function buildMap(u: EnvUpload, { onReview, refresh }: Omit<UploadsTableProps, "uploads">): Promise<void> {
  const r = await api.post<EnvUpload>(`/environment/uploads/${u.id}/build-map`);
  await refresh();
  if (r.status === "proposal_ready") onReview(u.id);
  else if (r.status === "processing") toast("The map agent is reading the diagram; you will be notified");
  else if (r.error) toast(r.error, { error: true });
}

function UploadAction({
  u,
  onReview,
  refresh,
}: {
  u: EnvUpload;
  onReview: (id: string) => void;
  refresh: () => Promise<void>;
}): ReactElement | null {
  // one request per click, held until the list has reloaded: the row's status only changes then
  const build = useSubmit(() => buildMap(u, { onReview, refresh }));
  // a diagram the policy sends to a cloud model goes only once the person agrees
  const warning = useCloudDiagramWarning();
  if (u.status === "proposal_ready")
    return (
      <Button size="sm" variant="primary" onClick={() => onReview(u.id)}>
        Review
      </Button>
    );
  if (BUILDABLE.includes(u.status))
    return (
      <>
        <Button
          size="sm"
          icon={<Wand2 size={13} />}
          busy={build.busy}
          onClick={() => void warning.guard(u.kind === "diagram", build.submit)}
        >
          Build map from this
        </Button>
        {warning.dialog}
      </>
    );
  if (u.status === "processing")
    return (
      <span className="row small muted">
        <span className="spinner" style={{ width: 12, height: 12 }} /> reading…
      </span>
    );
  return null;
}
