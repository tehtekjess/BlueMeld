import type { ReactElement } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, GitFork, GitMerge, PlayCircle } from "lucide-react";
import { ago, fmtTime } from "@shared/format";
import { Button } from "@shared/ui/Button";
import { StatusPill } from "@shared/ui/StatusPill";
import type { BoardHeader } from "@shared/types";

interface ReaderHeaderProps {
  h: BoardHeader;
  onReplay: () => void;
  onMerge: () => void;
}

/** The board's title, status, team and activity, with Replay, the team's mind map (read-only) and Merge. */
export function ReaderHeader({ h, onReplay, onMerge }: ReaderHeaderProps): ReactElement {
  const navigate = useNavigate();
  const inv = h.investigation;
  return (
    <header className="reader-head">
      <div className="row" style={{ gap: 10, minWidth: 0, flex: "1 1 320px" }}>
        <Button
          variant="ghost"
          size="sm"
          icon={<ArrowLeft size={15} />}
          aria-label="Back"
          onClick={() => navigate(-1)}
        />
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="reader-title">
            <span className="mono muted">#{inv.number}</span> {inv.title}
          </div>
          <div className="row-wrap small muted">
            <span>{h.workspace?.name}</span>
            <span>·</span>
            <StatusPill status={inv.status} />
            <span title={fmtTime(inv.opened_at)}>
              opened {ago(inv.opened_at)}
              {h.opened_by_name ? ` by ${h.opened_by_name}` : ""}
            </span>
            {h.members.length > 0 && <span>· {h.members.map((m) => m.name).join(", ")}</span>}
            <span>· active {ago(inv.last_activity_at)}</span>
          </div>
        </div>
      </div>
      <div className="row-wrap reader-actions">
        <Button size="sm" icon={<PlayCircle size={14} />} onClick={onReplay}>
          Replay
        </Button>
        {h.workspace && (
          <Link className="btn btn-sm" to={`/w/${h.workspace.id}/mindmap`}>
            <GitFork size={14} /> Mind map
          </Link>
        )}
        {inv.raw_status !== "merged" && (
          <Button size="sm" icon={<GitMerge size={14} />} onClick={onMerge}>
            Merge as duplicate
          </Button>
        )}
      </div>
    </header>
  );
}
