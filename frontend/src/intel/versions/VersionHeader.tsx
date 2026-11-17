import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, PlayCircle } from "lucide-react";
import { fmtTime } from "@shared/format";
import { Button } from "@shared/ui/Button";
import { Tlp } from "@shared/ui/Tlp";
import { TtpKey } from "@shared/ttp/TtpKey";
import type { VersionDetail } from "@shared/types";
import { ExportMenu } from "../common/ExportMenu";
import { VersionState } from "../common/VersionState";
import { isRecallable } from "./data";

interface VersionHeaderProps {
  v: VersionDetail;
  isLead: boolean;
  onReplay: () => void;
  onRecall: () => void;
}

/** The version page's title, state, and the replay, export and recall actions. */
export function VersionHeader({ v, isLead, onReplay, onRecall }: VersionHeaderProps): ReactElement {
  return (
    <div className="page-head">
      <div className="titles">
        <Link to="/versions" className="row small" style={{ gap: 4 }}>
          <ArrowLeft size={13} /> Versions
        </Link>
        <h1 className="row" style={{ gap: 8 }}>
          <TtpKey k={v.key} /> {v.title} <span className="muted">v{v.number}</span>
        </h1>
        <div className="sub row-wrap">
          <VersionState state={v.state} />
          <Tlp tlp={v.tlp} />
          <span>
            {v.workspace_name} · forwarded {fmtTime(v.created_at)} by {v.created_by_name}
          </span>
          {!v.is_current && <span className="badge badge-outline">not the current version</span>}
        </div>
      </div>
      <div className="row-wrap">
        <Link to={`/t/${v.ttp_report_id}`} className="btn">
          Open the live report
        </Link>
        <Button icon={<PlayCircle size={15} />} onClick={onReplay}>
          Replay
        </Button>
        <ExportMenu versionId={v.id} tlp={v.tlp} size="md" />
        {isLead && isRecallable(v.state) && (
          <Button variant="danger" onClick={onRecall}>
            Recall
          </Button>
        )}
      </div>
    </div>
  );
}
