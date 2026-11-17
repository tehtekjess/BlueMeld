import { useEffect, useState, type ReactElement } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { Megaphone, Play } from "lucide-react";
import { api } from "@shared/api";
import { useLabels } from "@shared/auth";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { Tlp } from "@shared/ui/Tlp";
import { toast, toastError } from "@shared/toast";
import { ago } from "@shared/format";
import { obsLabel, typeLabel } from "@shared/observables/labels";
import type { BoardHeader, Bulletin, Labels } from "@shared/types";
import { markBulletinsSeen } from "./bulletinsSeen";
import { qk } from "./data";

type Indicator = Bulletin["indicators"][number];

/** v2 indicators carry `type` (+ `subtype`); older ones `kind`. */
function indicatorType(i: Indicator): string {
  return i.type || i.kind || "";
}

/** The workspace's bulletins from the Intel cell, newest first; any of them can start an
 * investigation. Opening the page marks them seen in this browser. */
export function BulletinsPage(): ReactElement {
  const { wsId = "" } = useParams();
  const labels = useLabels();
  const q = useQuery({
    queryKey: qk.bulletins(wsId),
    queryFn: () => api.get<Bulletin[]>(`/workspaces/${wsId}/bulletins`),
  });
  const { busy, start } = useStartInvestigation(wsId, labels);

  useEffect(() => {
    if (q.data)
      markBulletinsSeen(
        wsId,
        q.data.map((b) => b.id),
      );
  }, [q.data, wsId]);

  return (
    <div className="page">
      <div className="page-head">
        <div className="titles">
          <h1>{labels.bulletins || "Bulletins"}</h1>
          <div className="sub">
            Releases from the {labels.intel_cell || "Intel cell"} to this{" "}
            {labels.workspace.toLowerCase() || "workspace"}.
          </div>
        </div>
      </div>
      <BulletinList q={q} wsId={wsId} labels={labels} busy={busy} onStart={start} />
    </div>
  );
}

/** The bulletins, or why there are none to show. */
function BulletinList({
  q,
  wsId,
  labels,
  busy,
  onStart,
}: {
  q: UseQueryResult<Bulletin[]>;
  wsId: string;
  labels: Labels;
  busy: string | null;
  onStart: (b: Bulletin) => Promise<void>;
}): ReactElement {
  const noun = labels.bulletins.toLowerCase() || "bulletins";
  if (q.isLoading) return <Loading />;
  if (q.error && !q.data)
    return <LoadError error={q.error} onRetry={() => q.refetch()} title={`Could not load the ${noun}`} />;
  if (!q.data?.length) return <Empty icon={<Megaphone size={28} />} title={`No ${noun} yet`} />;
  return (
    <div className="col" style={{ gap: 14 }}>
      {q.data.map((b) => (
        <BulletinCard key={b.id} b={b} wsId={wsId} labels={labels} busy={busy === b.id} onStart={onStart} />
      ))}
    </div>
  );
}

/** Start an investigation from a bulletin and open its board; `busy` is the bulletin starting. */
function useStartInvestigation(
  wsId: string,
  labels: Labels,
): { busy: string | null; start: (b: Bulletin) => Promise<void> } {
  const nav = useNavigate();
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const start = async (b: Bulletin) => {
    setBusy(b.id);
    try {
      const board = await api.post<BoardHeader & { existing?: boolean }>(`/bulletins/${b.id}/start-investigation`, {
        workspace_id: wsId,
      });
      // someone may have started one meanwhile: the server returns that board instead of a second
      if (board.existing)
        toast(
          `#${board.investigation.number} was already started from this ${labels.bulletin.toLowerCase() || "bulletin"}; opening it`,
        );
      void qc.invalidateQueries({ queryKey: qk.bulletins(wsId) });
      void qc.invalidateQueries({ queryKey: qk.list(wsId) });
      void nav(`/w/${wsId}/i/${board.investigation.id}`);
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(null);
    }
  };
  return { busy, start };
}

function BulletinCard({
  b,
  wsId,
  labels,
  busy,
  onStart,
}: {
  b: Bulletin;
  wsId: string;
  labels: Labels;
  busy: boolean;
  onStart: (b: Bulletin) => Promise<void>;
}): ReactElement {
  return (
    <article className="panel panel-pad bulletin">
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <h2 className="grow">{b.title}</h2>
        <Tlp tlp={b.tlp} />
        <span className="muted small">{ago(b.published_at)}</span>
      </div>
      {b.target_class && <div className="small muted">For: {b.target_class}</div>}
      {b.body && <p style={{ marginTop: 8 }}>{b.body}</p>}
      {b.what_to_look_for && (
        <div className="callout callout-info" style={{ marginTop: 10 }}>
          <div>
            <b>What to look for.</b> {b.what_to_look_for}
          </div>
        </div>
      )}
      <div className="bulletin-grid">
        {b.technique_ids.length > 0 && <Techniques ids={b.technique_ids} wsId={wsId} />}
        {b.indicators.length > 0 && <Indicators indicators={b.indicators} />}
      </div>
      <div className="row" style={{ marginTop: 12 }}>
        {b.investigation ? (
          <Link to={`/w/${wsId}/i/${b.investigation.id}`} className="btn btn-sm">
            Open #{b.investigation.number}, started from this
          </Link>
        ) : (
          <Button variant="primary" size="sm" icon={<Play size={13} />} busy={busy} onClick={() => onStart(b)}>
            Start {labels.investigation.toLowerCase() || "investigation"} from this{" "}
            {labels.bulletin.toLowerCase() || "bulletin"}
          </Button>
        )}
      </div>
    </article>
  );
}

function Techniques({ ids, wsId }: { ids: string[]; wsId: string }): ReactElement {
  return (
    <div>
      <div className="section-title">Techniques</div>
      <div className="row-wrap" style={{ marginTop: 4 }}>
        {ids.map((t) => (
          <Link key={t} to={`/w/${wsId}/attack/${t}`} className="badge badge-outline mono">
            {t}
          </Link>
        ))}
      </div>
    </div>
  );
}

function Indicators({ indicators }: { indicators: Indicator[] }): ReactElement {
  return (
    <div>
      <div className="section-title">Released indicators</div>
      <table className="table" style={{ marginTop: 4 }}>
        <tbody>
          {indicators.map((i) => {
            const type = indicatorType(i);
            return (
              <tr key={`${type}:${i.value}`}>
                <td>
                  <span className="badge" title={obsLabel(type, i.subtype)}>
                    {typeLabel(type)}
                  </span>
                </td>
                <td className="mono">{i.value}</td>
                <td className="muted small">{i.note}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
