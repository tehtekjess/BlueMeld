// The versions of a TTP report sent to Management, loaded when opened.
import { useState, type ReactElement } from "react";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Download } from "lucide-react";
import { api, download } from "@shared/api";
import { Button } from "@shared/ui/Button";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { queryFailed } from "@shared/ui/QueryState";
import { Tlp } from "@shared/ui/Tlp";
import { toastError } from "@shared/toast";
import { ago } from "@shared/format";
import type { Version } from "@shared/types";
import { useBoardCtx } from "../ctx";

const STATE_BADGE: Readonly<Record<Version["state"], string>> = {
  accepted: "badge-ok",
  pending: "badge-info",
  recalled: "badge-danger",
  returned: "badge-warn",
  superseded: "badge-warn",
};

function VersionItem({ v }: { v: Version }): ReactElement {
  return (
    <li>
      <div className="row" style={{ gap: 8 }}>
        <b>v{v.number}</b>
        <span className={`badge ${STATE_BADGE[v.state]}`}>{v.state}</span>
        <Tlp tlp={v.tlp} />
        <span className="muted small">{ago(v.created_at)}</span>
        <span className="spacer" />
        <Button
          size="sm"
          variant="ghost"
          icon={<Download size={13} />}
          onClick={() => download(`/versions/${v.id}/export?format=pdf`).catch(toastError)}
        >
          PDF
        </Button>
      </div>
      {v.change_note && <div className="small">{v.change_note}</div>}
      {v.return_feedback && <div className="small muted">Returned: {v.return_feedback}</div>}
      {v.recall_reason && <div className="small muted">Recalled: {v.recall_reason}</div>}
    </li>
  );
}

function VersionList({ q }: { q: UseQueryResult<Version[]> }): ReactElement {
  const b = useBoardCtx();
  if (queryFailed(q))
    return <LoadError error={q.error} onRetry={() => q.refetch()} title="Could not load the versions" />;
  if (q.isLoading) return <Loading />;
  if (!q.data?.length)
    return (
      <div className="muted small">
        None yet. The {b.labels.intel_cell || "Intel cell"} creates a version when it forwards the report.
      </div>
    );
  return (
    <ul className="plain-list versions">
      {q.data.map((v) => (
        <VersionItem key={v.id} v={v} />
      ))}
    </ul>
  );
}

/** The versions sent to Management, behind a toggle (fetched only when shown). */
export function VersionsBlock({ id }: { id: string }): ReactElement {
  const b = useBoardCtx();
  const [open, setOpen] = useState(false);
  const q = useQuery({
    queryKey: ["ttp", id, "versions"],
    queryFn: () => api.get<Version[]>(`/ttp-reports/${id}/versions`),
    enabled: open,
  });
  return (
    <section className="tf-sec">
      <button type="button" className="tf-label linkish" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />} Versions sent to{" "}
        {b.labels.management || "Management"}
      </button>
      {open && <VersionList q={q} />}
    </section>
  );
}
