import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@shared/api";
import { useLabels } from "@shared/auth";
import { fmtTime } from "@shared/format";
import { QueryState } from "@shared/ui/QueryState";
import { Modal } from "@shared/ui/Modal";
import { ObservablePill } from "@shared/board/ObservablePill";
import { SystemPill } from "@shared/board/SystemPill";
import { TtpKey } from "@shared/ttp/TtpKey";
import type { ObservableDetail } from "@shared/types";
import { RelationList } from "@shared/observables/RelationList";
import { ik } from "../keys";
import { IocDecision } from "./IocDecision";
import { IocStateBadge } from "./IocStateBadge";

interface ObservableModalProps {
  id: string;
  onClose: () => void;
  /** The workspace the observable was opened from, named in the header. */
  workspaceName?: string | null;
}

/** Where an observable is seen (its workspace only), the system it names, and the Intel IOC
 * decision. */
export function ObservableModal({ id, onClose, workspaceName }: ObservableModalProps): ReactElement {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ik.observable(id),
    queryFn: () => api.get<ObservableDetail>(`/observables/${id}`),
  });
  const o = q.data;
  const handleDecided = () => {
    void q.refetch();
    void qc.invalidateQueries({ queryKey: ik.all });
    void qc.invalidateQueries({ queryKey: ik.boards });
  };
  return (
    <Modal wide title="Observable" onClose={onClose}>
      {o ? (
        <ObservableBody o={o} workspaceName={workspaceName} onDecided={handleDecided} onClose={onClose} />
      ) : (
        <QueryState query={q} errorTitle="Could not load the observable" />
      )}
    </Modal>
  );
}

interface ObservableBodyProps {
  o: ObservableDetail;
  workspaceName?: string | null;
  onDecided: () => void;
  onClose: () => void;
}

function ObservableBody({ o, workspaceName, onDecided, onClose }: ObservableBodyProps): ReactElement {
  const labels = useLabels();
  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="row-wrap" style={{ gap: 8 }}>
        <ObservablePill o={o} />
        <IocStateBadge state={o.ioc} />
        {o.ioc_by_role && (
          <span className="muted small">decided by the {o.ioc_by_role === "intel" ? labels.intel_cell : "team"}</span>
        )}
        {o.common && (
          <span className="badge badge-outline" title="Marked common: excluded from overlaps and adjacency">
            common
          </span>
        )}
        {workspaceName && <span className="muted small">· {workspaceName}</span>}
      </div>
      {o.ioc_note && <div className="callout small">{o.ioc_note}</div>}
      <div className="row-wrap">
        <span className="section-title">IOC decision</span>
        <IocDecision obsId={o.id} state={o.ioc} note={o.ioc_note} onDone={onDecided} />
      </div>
      <ObservableFacts o={o} />
      <ObservableUses o={o} onClose={onClose} />
    </div>
  );
}

function ObservableFacts({ o }: { o: ObservableDetail }): ReactElement {
  return (
    <dl className="kv">
      <dt>First seen</dt>
      <dd>{fmtTime(o.first_seen)}</dd>
      {o.system && (
        <>
          <dt>Names system</dt>
          <dd>
            <SystemPill s={o.system} />
          </dd>
        </>
      )}
      {o.relations.length > 0 && (
        <>
          <dt>Relations</dt>
          <dd>
            <RelationList value={o.value} relations={o.relations} />
          </dd>
        </>
      )}
    </dl>
  );
}

/** The investigations and TTP reports the observable appears on; a link closes the dialog. */
function ObservableUses({ o, onClose }: { o: ObservableDetail; onClose: () => void }): ReactElement {
  const labels = useLabels();
  return (
    <>
      <div>
        <div className="section-title">
          {labels.investigations || "Investigations"} ({o.investigations.length})
        </div>
        {o.investigations.length ? (
          <ul className="plain-list">
            {o.investigations.map((i) => (
              <li key={i.id}>
                <Link to={`/b/${i.id}`} onClick={onClose}>
                  #{i.number} {i.title}
                </Link>
                <span className="muted small"> · {i.confirmed ? "tagged" : "mentioned only"}</span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="muted small">Not on any investigation.</div>
        )}
      </div>
      <div>
        <div className="section-title">TTP reports ({o.ttp_reports.length})</div>
        {o.ttp_reports.length ? (
          <ul className="plain-list">
            {o.ttp_reports.map((t) => (
              <li key={t.id} className="row" style={{ gap: 6 }}>
                <TtpKey k={t.key} />
                <Link to={`/t/${t.id}`} onClick={onClose} className="ellipsis">
                  {t.title}
                </Link>
                <span className="muted small">{t.status.replace("_", " ")}</span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="muted small">No TTP report cites it.</div>
        )}
      </div>
    </>
  );
}
