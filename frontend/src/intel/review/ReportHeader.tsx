import type { ReactElement } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, FilePenLine, Forward, Pause, Play, PlayCircle, Undo2 } from "lucide-react";
import { ago, fmtTime } from "@shared/format";
import { Button } from "@shared/ui/Button";
import { Tlp } from "@shared/ui/Tlp";
import { TtpKey } from "@shared/ttp/TtpKey";
import { TtpStatusPill } from "@shared/ttp/TtpStatusPill";
import type { TTPReport } from "@shared/types";
import { WITH_INTEL } from "../constants";
import { ClaimButton } from "./ClaimButton";
import type { ReviewModalKind } from "./ReviewModals";

interface ReportHeaderProps {
  t: TTPReport;
  /** The report id from the URL. */
  id: string;
  isLead: boolean;
  workspaceName: string;
  onOpen: (modal: ReviewModalKind) => void;
  onClaimed: () => void;
}

/** The review page's header: the report, where it comes from, and the Intel actions on it. */
export function ReportHeader({ t, id, isLead, workspaceName, onOpen, onClaimed }: ReportHeaderProps): ReactElement {
  const navigate = useNavigate();
  return (
    <header className="reader-head">
      <div className="row" style={{ gap: 10, minWidth: 0, flex: "1 1 360px" }}>
        <Button
          variant="ghost"
          size="sm"
          icon={<ArrowLeft size={15} />}
          aria-label="Back"
          onClick={() => navigate(-1)}
        />
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="reader-title row" style={{ gap: 8 }}>
            <TtpKey k={t.key} /> <span>{t.title}</span>
          </div>
          <ReportMeta t={t} workspaceName={workspaceName} />
        </div>
      </div>
      <div className="row-wrap reader-actions">
        <Button size="sm" icon={<PlayCircle size={14} />} onClick={() => onOpen("replay")}>
          Replay
        </Button>
        {t.raw_status === "submitted" && <ClaimButton id={id} onDone={onClaimed} />}
        {WITH_INTEL.has(t.raw_status) && <IntelActions t={t} id={id} isLead={isLead} onOpen={onOpen} />}
      </div>
    </header>
  );
}

/** Status, stage, hold, marking, workspace, origin board, and who submitted it when. */
function ReportMeta({ t, workspaceName }: { t: TTPReport; workspaceName: string }): ReactElement {
  const origin = t.investigations.find((i) => i.id === t.investigation_id);
  return (
    <div className="row-wrap small muted">
      <TtpStatusPill status={t.status_label} />
      {t.stage && <span className="badge badge-outline">{t.stage.label}</span>}
      {t.held && <span className="badge badge-warn">held</span>}
      <Tlp tlp={t.tlp} />
      <span>{workspaceName}</span>
      <span>·</span>
      <Link to={`/b/${t.investigation_id}`}>
        #{origin?.number ?? ""} {origin?.title || "Origin investigation"}
      </Link>
      {t.submitted_at && <span title={fmtTime(t.submitted_at)}>· submitted {ago(t.submitted_at)}</span>}
      {t.created_by_name && <span>· by {t.created_by_name}</span>}
    </div>
  );
}

interface IntelActionsProps {
  t: TTPReport;
  id: string;
  isLead: boolean;
  onOpen: (modal: ReviewModalKind) => void;
}

/** Return, hold, version check and forward, while the report is with the Intel cell. */
function IntelActions({ t, id, isLead, onOpen }: IntelActionsProps): ReactElement {
  return (
    <>
      <Button size="sm" icon={<Undo2 size={14} />} onClick={() => onOpen("return")}>
        Return
      </Button>
      <Button size="sm" icon={t.held ? <Play size={14} /> : <Pause size={14} />} onClick={() => onOpen("hold")}>
        {t.held ? "Release hold" : "Hold"}
      </Button>
      {isLead && (
        <Link className="btn btn-sm" to={`/t/${id}/version`}>
          <FilePenLine size={14} /> Version check
        </Link>
      )}
      <Button size="sm" variant="primary" icon={<Forward size={14} />} onClick={() => onOpen("forward")}>
        Forward
      </Button>
    </>
  );
}
