import { useState, type ReactElement } from "react";
import { useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { Check, ChevronDown, ChevronRight, Megaphone } from "lucide-react";
import { api } from "@shared/api";
import { useLabels } from "@shared/auth";
import { fmtTime } from "@shared/format";
import { obsLabel } from "@shared/observables/labels";
import { toast, toastError } from "@shared/toast";
import type { Bulletin } from "@shared/types";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { Seg } from "@shared/ui/Seg";
import { Tlp } from "@shared/ui/Tlp";
import { useBulletins } from "./data";

/** Bulletins (advisories) the Intel cell released to the teams, for Management to acknowledge. */
export function BulletinsPage(): ReactElement {
  const labels = useLabels();
  const query = useBulletins();
  const [filter, setFilter] = useState<"all" | "unacked">("all");
  const rows = (query.data ?? []).filter((b) => filter === "all" || !b.acknowledged);
  const title = labels.bulletins || "Bulletins";
  return (
    <div className="page mg-page">
      <div className="page-head">
        <div className="titles">
          <h1>{title}</h1>
          <div className="sub">
            Released by the {labels.intel_cell || "Intel cell"} to the{" "}
            {(labels.workspaces || "workspaces").toLowerCase()}.
          </div>
        </div>
        <Seg
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: "All" },
            { value: "unacked", label: "Not acknowledged" },
          ]}
        />
      </div>
      <BulletinList
        query={query}
        rows={rows}
        title={title}
        emptyTitle={filter === "unacked" ? "Everything is acknowledged" : `No ${title.toLowerCase()} yet`}
      />
    </div>
  );
}

interface BulletinListProps {
  query: UseQueryResult<Bulletin[]>;
  rows: Bulletin[];
  /** The organization's name for bulletins. */
  title: string;
  emptyTitle: string;
}

function BulletinList({ query, rows, title, emptyTitle }: BulletinListProps): ReactElement {
  if (query.isLoading) return <Loading />;
  if (query.error && !query.data)
    return (
      <LoadError
        error={query.error}
        title={`Could not load the ${title.toLowerCase()}`}
        onRetry={() => query.refetch()}
      />
    );
  if (rows.length === 0) return <Empty icon={<Megaphone size={28} />} title={emptyTitle} />;
  return (
    <ul className="mg-bullets">
      {rows.map((b) => (
        <li key={b.id}>
          <BulletinCard b={b} />
        </li>
      ))}
    </ul>
  );
}

function BulletinCard({ b }: { b: Bulletin }): ReactElement {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [showInd, setShowInd] = useState(false);
  const ack = async () => {
    setBusy(true);
    try {
      await api.post(`/management/bulletins/${b.id}/acknowledge`, {});
      toast("Acknowledged");
      void qc.invalidateQueries({ queryKey: ["mgmt", "bulletins"] });
      void qc.invalidateQueries({ queryKey: ["mgmt", "acks"] });
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <article className="panel panel-pad mg-bulletin">
      <div className="row-wrap">
        <Tlp tlp={b.tlp} />
        <span className="muted small">Published {fmtTime(b.published_at)}</span>
        {b.target_class && <span className="badge">{b.target_class}</span>}
        <span className="spacer" />
        {b.acknowledged ? (
          <span className="badge badge-ok">
            <Check size={12} /> Acknowledged
          </span>
        ) : (
          <Button size="sm" icon={<Check size={14} />} busy={busy} onClick={ack}>
            Acknowledge
          </Button>
        )}
      </div>
      <h2 className="mg-bulletin-title">{b.title}</h2>
      {b.body && <p className="mg-bulletin-body">{b.body}</p>}
      {b.what_to_look_for && (
        <div className="mg-bulletin-look">
          <div className="section-title">What to look for</div>
          <p>{b.what_to_look_for}</p>
        </div>
      )}
      {b.source_note && <div className="small muted">Source: {b.source_note}</div>}
      <div className="row-wrap">
        {b.technique_ids.map((t) => (
          <span key={t} className="badge badge-outline mono">
            {t}
          </span>
        ))}
        {b.indicators.length > 0 && (
          <button className="btn btn-ghost btn-sm" onClick={() => setShowInd((x) => !x)} aria-expanded={showInd}>
            {showInd ? <ChevronDown size={14} /> : <ChevronRight size={14} />} {b.indicators.length} released indicator
            {b.indicators.length === 1 ? "" : "s"}
          </button>
        )}
      </div>
      {showInd && (
        <ul className="mg-indicators">
          {b.indicators.map((i) => (
            <li key={`${i.type || i.kind}:${i.value}`}>
              <span className="badge">{obsLabel(i.type || i.kind || "", i.subtype)}</span>{" "}
              <span className="mono">{i.value}</span>
              {i.note && <span className="muted small"> · {i.note}</span>}
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}
