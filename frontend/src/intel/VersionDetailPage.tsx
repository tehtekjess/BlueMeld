import { useState, type ReactElement } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { errorText, isNotFound } from "@shared/api";
import { useLabels } from "@shared/auth";
import { Empty } from "@shared/ui/Empty";
import { QueryState } from "@shared/ui/QueryState";
import { evidenceDownloadUrl } from "@shared/board/evidence";
import { TTPView } from "@shared/ttp/TTPView";
import { useIsLead } from "./common/hooks";
import { RecallModal } from "./common/RecallModal";
import { ReplayOverlay } from "./common/ReplayOverlay";
import { managementSnapshot } from "./common/snapshot";
import { ik } from "./keys";
import { fetchVersionReplay, useVersionDetail } from "./versions/data";
import { VersionHeader } from "./versions/VersionHeader";
import { VersionSidebar } from "./versions/VersionSidebar";

/** One version, rendered as Management sees it (released evidence only), with its history,
 * Management's comments, and the replay. */
export function VersionDetailPage(): ReactElement {
  const { vid = "" } = useParams();
  // keyed by the version, so a dialog on one version never carries over to another
  return <VersionView key={vid} id={vid} />;
}

function VersionView({ id: vid }: { id: string }): ReactElement {
  const labels = useLabels();
  const isLead = useIsLead();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const q = useVersionDetail(vid);
  const [replay, setReplay] = useState(false);
  const [recall, setRecall] = useState(false);
  if (isNotFound(q.error))
    return (
      <div className="page">
        <Empty title="Version not found">{errorText(q.error)}</Empty>
      </div>
    );
  if (!q.data)
    return (
      <div className="page">
        <QueryState query={q} errorTitle="Could not load this version" />
      </div>
    );
  const v = q.data;
  return (
    <div className="page">
      <VersionHeader v={v} isLead={isLead} onReplay={() => setReplay(true)} onRecall={() => setRecall(true)} />
      <div className="vd-grid">
        <section className="panel panel-pad">
          <div className="callout callout-info small" style={{ marginBottom: 12 }}>
            As {labels.management} sees it: only released evidence, no raw evidence text.
          </div>
          <TTPView
            ttp={managementSnapshot(v.snapshot)}
            audience="management"
            onActor={(id) => navigate(`/actors/${id}`)}
            onInvestigation={(id) => navigate(`/b/${id}`)}
            evidenceHref={(e) => (e.management_visible && !e.tombstoned ? evidenceDownloadUrl(e.id) : null)}
          />
        </section>
        <VersionSidebar v={v} />
      </div>
      {replay && (
        <ReplayOverlay
          title={`${v.title} · v${v.number}`}
          subtitle={`As ${labels.management} sees it`}
          load={() => fetchVersionReplay(v.id)}
          onClose={() => setReplay(false)}
        />
      )}
      {recall && (
        <RecallModal
          version={v}
          onClose={() => setRecall(false)}
          onDone={() => {
            void qc.invalidateQueries({ queryKey: ik.all });
          }}
        />
      )}
    </div>
  );
}
