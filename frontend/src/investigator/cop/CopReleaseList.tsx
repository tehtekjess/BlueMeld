// Every COP release delivered to this workspace (Environment page), each opening the import dialog.
import { useState, type ReactElement } from "react";
import { Cloud } from "lucide-react";
import { useLabels } from "@shared/auth";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { Tlp } from "@shared/ui/Tlp";
import { ago, fmtTime } from "@shared/format";
import type { WorkspaceRelease } from "@shared/types";
import { useCopReleases } from "../data";
import { ImportDialog } from "./ImportDialog";
import { needsImport, pendingSummary } from "./releases";

/** Every release delivered to this workspace (Environment page). */
export function CopReleaseList({ wsId }: { wsId: string }): ReactElement {
  const q = useCopReleases(wsId);
  const labels = useLabels();
  const [open, setOpen] = useState<string | null>(null);
  if (q.isLoading) return <Loading />;
  if (q.error && !q.data)
    return <LoadError error={q.error} onRetry={() => q.refetch()} title="Could not load the COP releases" />;
  if (!q.data?.length)
    return (
      <Empty icon={<Cloud size={26} />} title="No COP releases yet">
        When the {labels.intel_cell || "Intel cell"} releases the common operating picture to this team, it shows up
        here to review and import.
      </Empty>
    );
  return (
    <>
      <table className="table">
        <thead>
          <tr>
            <th>Release</th>
            <th className="hide-sm">Layers</th>
            <th>Published</th>
            <th>Your map</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {q.data.map((r) => (
            <ReleaseRow key={r.id} r={r} onOpen={() => setOpen(r.id)} />
          ))}
        </tbody>
      </table>
      {open && <ImportDialog wsId={wsId} releaseId={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function ReleaseRow({ r, onOpen }: { r: WorkspaceRelease; onOpen: () => void }): ReactElement {
  const pending = needsImport(r);
  return (
    <tr>
      <td>
        <div className="row-wrap" style={{ gap: 6 }}>
          <b>v{r.number}</b> {r.title} <Tlp tlp={r.tlp} />
        </div>
        {r.note && <div className="small muted">{r.note}</div>}
        <div className="small faint">
          {r.counts.systems} systems · {r.counts.subnets} subnets
          {r.counts.ttp_lines ? ` · ${r.counts.ttp_lines} TTP lines` : ""}
        </div>
      </td>
      <td className="hide-sm small">{r.layers.join(", ")}</td>
      <td className="small muted nowrap" title={fmtTime(r.published_at)}>
        {ago(r.published_at)}
      </td>
      <td className="small">
        {r.imported_at ? (
          <span className="muted">imported {ago(r.imported_at)}</span>
        ) : (
          <span className="badge badge-warn">not imported</span>
        )}
        {pending && r.imported_at && <div>{pendingSummary(r)}</div>}
      </td>
      <td className="nowrap">
        <Button size="sm" variant={pending ? "primary" : "default"} onClick={onOpen}>
          {pending ? "Review and import" : "Review"}
        </Button>
      </td>
    </tr>
  );
}
