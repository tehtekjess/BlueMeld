import type { ReactElement } from "react";
import { useLabels } from "@shared/auth";
import { fmtTime } from "@shared/format";
import { Modal } from "@shared/ui/Modal";
import { QueryView } from "@shared/ui/QueryView";
import { Tlp } from "@shared/ui/Tlp";
import { SystemPill } from "@shared/board/SystemPill";
import type { Band, CopRelease, MapNode } from "@shared/types";
import { useCopRelease } from "./data";

const BANDS: readonly Band[] = ["blue", "grey", "red"];

interface ReleaseDetailProps {
  /** The release's list row; the dialog loads its snapshot. */
  row: CopRelease;
  onClose: () => void;
}

/** One release: its counts, who received it, and its systems by band. */
export function ReleaseDetail({ row, onClose }: ReleaseDetailProps): ReactElement {
  const q = useCopRelease(row.id);
  return (
    <Modal wide title={`Release #${row.number}: ${row.title}`} onClose={onClose}>
      <QueryView query={q} errorTitle="Could not load the release">
        {(r) => <ReleaseBody row={row} r={r} />}
      </QueryView>
    </Modal>
  );
}

function ReleaseBody({ row, r }: { row: CopRelease; r: CopRelease }): ReactElement {
  const snap = r.snapshot;
  const byBand = (b: Band) => (snap?.nodes ?? []).filter((n) => n.band === b);
  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="row-wrap small">
        <Tlp tlp={r.tlp} /> published {fmtTime(r.published_at)}
        <span className="muted">· layers: {r.layers.join(", ")}</span>
      </div>
      {r.note && <div className="callout small">{r.note}</div>}
      <div className="grid-stats">
        <Stat n={r.counts.systems} label="Systems" />
        <Stat n={r.counts.subnets} label="Subnets" />
        <Stat n={r.counts.ttp_lines} label="Actor TTP lines" />
        <Stat n={(snap?.edges ?? []).length} label="Links and trusts" />
      </div>
      <DeliveredList row={row} />
      {BANDS.map((b) => (byBand(b).length ? <BandSystems key={b} band={b} nodes={byBand(b)} /> : null))}
    </div>
  );
}

function Stat({ n, label }: { n: number; label: string }): ReactElement {
  return (
    <div className="panel stat">
      <div className="n">{n}</div>
      <div className="l">{label}</div>
    </div>
  );
}

function DeliveredList({ row }: { row: CopRelease }): ReactElement {
  const labels = useLabels();
  return (
    <div>
      <div className="section-title">Delivered to</div>
      {row.management_only ? (
        <div className="small">{labels.management} only; no team received it.</div>
      ) : (
        <ul className="plain-list">
          {(row.delivered_to ?? []).map((d) => (
            <li key={d.workspace_id} className="small">
              {d.name} ·{" "}
              {d.imported_at ? `imported ${fmtTime(d.imported_at)}` : <span className="muted">not imported yet</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function BandSystems({ band, nodes }: { band: Band; nodes: MapNode[] }): ReactElement {
  return (
    <div>
      <div className="section-title">
        {band} space ({nodes.length})
      </div>
      <div className="row-wrap" style={{ gap: 4 }}>
        {nodes.map((n) => (
          <SystemPill key={n.id} s={n} title={n.role || undefined} />
        ))}
      </div>
    </div>
  );
}
