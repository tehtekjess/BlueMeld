import type { ReactElement } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { Layers } from "lucide-react";
import { useLabels } from "@shared/auth";
import { fmtTime, plural } from "@shared/format";
import type { CopRelease } from "@shared/types";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { Tlp } from "@shared/ui/Tlp";
import { useCopReleases } from "../data";

const LAYER_LABEL: Readonly<Record<string, string>> = {
  baseline: "Our network",
  red_infra: "Attacker infrastructure",
  actor_ttps: "Attack techniques by actor",
};

/** The pictures the Intel cell released to the teams. */
export function CopReleases(): ReactElement {
  const releases = useCopReleases();
  return (
    <section className="panel">
      <div className="panel-head">
        <Layers size={16} className="muted" />
        <h3>Releases to the teams</h3>
        {releases.data && <span className="badge">{releases.data.length}</span>}
      </div>
      <ReleaseList query={releases} />
    </section>
  );
}

function ReleaseList({ query }: { query: UseQueryResult<CopRelease[]> }): ReactElement {
  const labels = useLabels();
  const releases = query.data;
  if (query.isLoading) return <Loading />;
  if (query.error && !releases)
    return <LoadError error={query.error} title="Could not load the releases" onRetry={() => query.refetch()} />;
  if (!releases?.length)
    return (
      <div className="panel-pad muted small">
        The {labels.intel_cell || "Intel cell"} has not released the picture yet.
      </div>
    );
  return (
    <ul className="mg-releases">
      {releases.map((r) => (
        <li key={r.id}>
          <ReleaseRow r={r} />
        </li>
      ))}
    </ul>
  );
}

function ReleaseRow({ r }: { r: CopRelease }): ReactElement {
  const labels = useLabels();
  return (
    <>
      <div className="row-wrap">
        <b>
          #{r.number} {r.title}
        </b>
        <Tlp tlp={r.tlp} />
        {r.management_only && <span className="badge badge-mgmt">for {labels.management || "Management"} only</span>}
        <span className="spacer" />
        <span className="muted small">{fmtTime(r.published_at)}</span>
      </div>
      {r.note && <div className="small">{r.note}</div>}
      <div className="row-wrap small muted">
        {r.layers.map((l) => (
          <span key={l} className="badge badge-outline">
            {LAYER_LABEL[l] || l}
          </span>
        ))}
        <span>
          {plural(r.counts.systems, "system")}
          {r.counts.ttp_lines ? ` · ${plural(r.counts.ttp_lines, "technique line")}` : ""}
        </span>
      </div>
    </>
  );
}
