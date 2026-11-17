import { useState, type ReactElement } from "react";
import { Send } from "lucide-react";
import { useLabels } from "@shared/auth";
import { fmtTime } from "@shared/format";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import { QueryView } from "@shared/ui/QueryView";
import { Tlp } from "@shared/ui/Tlp";
import type { CopRelease } from "@shared/types";
import { LAYER_SHORT } from "./constants";
import { useCopReleases } from "./data";
import { ReleaseDetail } from "./ReleaseDetail";

interface ReleasesProps {
  /** Opens the release dialog; the Intel lead only. */
  onNew?: () => void;
}

/** The releases tab: every COP release, who received it, and whether they imported it. */
export function Releases({ onNew }: ReleasesProps): ReactElement {
  const labels = useLabels();
  const q = useCopReleases();
  const [open, setOpen] = useState<CopRelease | null>(null);
  const empty = (
    <div className="panel">
      <Empty title="No releases yet">
        {onNew ? (
          <Button size="sm" variant="primary" icon={<Send size={13} />} onClick={onNew}>
            Release the COP
          </Button>
        ) : (
          `The ${labels.intel_cell} lead releases the COP.`
        )}
      </Empty>
    </div>
  );
  return (
    <QueryView query={q} errorTitle="Could not load the COP releases" empty={empty}>
      {(rows) => (
        <>
          <ReleaseTable rows={rows} onOpen={setOpen} />
          {open && <ReleaseDetail row={open} onClose={() => setOpen(null)} />}
        </>
      )}
    </QueryView>
  );
}

function ReleaseTable({ rows, onOpen }: { rows: CopRelease[]; onOpen: (r: CopRelease) => void }): ReactElement {
  return (
    <div className="panel">
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Release</th>
              <th>TLP</th>
              <th>Layers</th>
              <th>Contents</th>
              <th>Delivered to</th>
              <th>Published</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <ReleaseRow key={r.id} r={r} onOpen={() => onOpen(r)} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ReleaseRow({ r, onOpen }: { r: CopRelease; onOpen: () => void }): ReactElement {
  return (
    <tr>
      <td style={{ minWidth: 220 }}>
        <b>#{r.number}</b> {r.title}
        {r.note && (
          <div className="muted small ellipsis" style={{ maxWidth: 360 }}>
            {r.note}
          </div>
        )}
      </td>
      <td>
        <Tlp tlp={r.tlp} />
      </td>
      <td className="small">{r.layers.map((l) => LAYER_SHORT[l] ?? l).join(", ")}</td>
      <td className="small nowrap">
        {r.counts.systems} systems · {r.counts.subnets} subnets
        {r.counts.ttp_lines > 0 && <> · {r.counts.ttp_lines} TTP lines</>}
      </td>
      <td className="small">
        <DeliveredTo r={r} />
      </td>
      <td className="nowrap small">{fmtTime(r.published_at)}</td>
      <td>
        <Button size="sm" onClick={onOpen}>
          Details
        </Button>
      </td>
    </tr>
  );
}

function DeliveredTo({ r }: { r: CopRelease }): ReactElement {
  const labels = useLabels();
  if (r.management_only) return <span className="badge badge-mgmt">{labels.management} only</span>;
  return (
    <>
      {(r.delivered_to ?? []).map((d) => (
        <div key={d.workspace_id}>
          {d.name}{" "}
          {d.imported_at ? (
            <span className="badge badge-ok">imported</span>
          ) : (
            <span className="badge badge-outline">not imported</span>
          )}
        </div>
      ))}
    </>
  );
}
