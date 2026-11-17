import { useState, type ReactElement } from "react";
import { Link } from "react-router-dom";
import { PlayCircle } from "lucide-react";
import { useLabels } from "@shared/auth";
import { fmtTime } from "@shared/format";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { queryFailed } from "@shared/ui/QueryState";
import { Loading } from "@shared/ui/Loading";
import { Tlp } from "@shared/ui/Tlp";
import type { Version } from "@shared/types";
import { ExportMenu } from "../common/ExportMenu";
import { RecallModal } from "../common/RecallModal";
import { ReplayOverlay } from "../common/ReplayOverlay";
import { VersionState } from "../common/VersionState";
import { fetchVersionReplay, useTtpVersions } from "./data";

interface VersionsTabProps {
  ttpId: string;
  isLead: boolean;
  /** Called after a recall. */
  onChanged: () => void;
}

/** The versions a report was forwarded as: replay, export, and (Intel lead) recall. */
export function VersionsTab({ ttpId, isLead, onChanged }: VersionsTabProps): ReactElement {
  const labels = useLabels();
  const q = useTtpVersions(ttpId);
  const [recall, setRecall] = useState<Version | null>(null);
  const [replay, setReplay] = useState<Version | null>(null);
  if (queryFailed(q))
    return <LoadError error={q.error} onRetry={() => q.refetch()} title="Could not load the versions" />;
  if (q.isLoading) return <Loading />;
  const rows = q.data ?? [];
  if (!rows.length)
    return (
      <Empty title="No versions yet">A version is created when the report is forwarded to {labels.management}.</Empty>
    );
  return (
    <>
      <ul className="gap-list">
        {rows.map((v) => (
          <VersionItem key={v.id} v={v} isLead={isLead} onReplay={() => setReplay(v)} onRecall={() => setRecall(v)} />
        ))}
      </ul>
      {recall && <RecallModal version={recall} onClose={() => setRecall(null)} onDone={onChanged} />}
      {replay && (
        <ReplayOverlay
          title={`${replay.title} · v${replay.number}`}
          subtitle={`As ${labels.management} sees it`}
          load={() => fetchVersionReplay(replay.id)}
          onClose={() => setReplay(null)}
        />
      )}
    </>
  );
}

interface VersionItemProps {
  v: Version;
  isLead: boolean;
  onReplay: () => void;
  onRecall: () => void;
}

function VersionItem({ v, isLead, onReplay, onRecall }: VersionItemProps): ReactElement {
  return (
    <li>
      <div className="row-wrap">
        <Link to={`/versions/${v.id}`}>
          <b>v{v.number}</b>
        </Link>
        <VersionState state={v.state} />
        <Tlp tlp={v.tlp} />
        <span className="muted small">
          {fmtTime(v.created_at)} · {v.created_by_name}
        </span>
      </div>
      {v.change_note && <div className="small">{v.change_note}</div>}
      {v.return_feedback && <div className="small muted">Returned: {v.return_feedback}</div>}
      {v.recall_reason && <div className="small muted">Recalled: {v.recall_reason}</div>}
      <div className="row-wrap" style={{ marginTop: 6 }}>
        <Button size="sm" icon={<PlayCircle size={13} />} onClick={onReplay}>
          Replay
        </Button>
        <ExportMenu versionId={v.id} tlp={v.tlp} />
        {isLead && (v.state === "pending" || v.state === "accepted") && (
          <Button size="sm" variant="ghost" onClick={onRecall}>
            Recall
          </Button>
        )}
      </div>
    </li>
  );
}
