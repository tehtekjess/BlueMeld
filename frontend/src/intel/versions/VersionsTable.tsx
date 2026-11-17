import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { PlayCircle } from "lucide-react";
import { useLabels } from "@shared/auth";
import { ago, fmtTime } from "@shared/format";
import { Button } from "@shared/ui/Button";
import { Tlp } from "@shared/ui/Tlp";
import { ActorBadge } from "@shared/ttp/ActorBadge";
import { TechniqueLabel } from "@shared/ttp/TechniqueLabel";
import { TtpKey } from "@shared/ttp/TtpKey";
import type { Version } from "@shared/types";
import { ExportMenu } from "../common/ExportMenu";
import { VersionState } from "../common/VersionState";
import { isRecallable } from "./data";

interface VersionsTableProps {
  rows: Version[];
  isLead: boolean;
  /** The workspace's name, when the row does not carry it. */
  wsName: (id: string) => string;
  onReplay: (v: Version) => void;
  onRecall: (v: Version) => void;
}

/** Versions with their technique, actor, workspace, marking, state and decision. */
export function VersionsTable({ rows, isLead, wsName, onReplay, onRecall }: VersionsTableProps): ReactElement {
  const labels = useLabels();
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>Version</th>
            <th>Technique</th>
            <th>Actor</th>
            <th>{labels.workspace}</th>
            <th>TLP</th>
            <th>State</th>
            <th>Created</th>
            <th>Decision</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((v) => (
            <tr key={v.id}>
              <td style={{ minWidth: 240 }}>
                <VersionLink v={v} />
              </td>
              <td>
                <TechniqueLabel t={v.technique} attackId={v.attack_id} />
              </td>
              <td className="nowrap">
                <ActorBadge actor={v.threat_actor} confidence={v.attribution_confidence} size="sm" />
              </td>
              <td className="nowrap">{v.workspace_name || wsName(v.workspace_id)}</td>
              <td>
                <Tlp tlp={v.tlp} />
              </td>
              <td>
                <VersionState state={v.state} />
              </td>
              <td className="nowrap small" title={fmtTime(v.created_at)}>
                {ago(v.created_at)}
                <div className="muted tiny">{v.created_by_name}</div>
              </td>
              <td className="small" style={{ maxWidth: 260 }}>
                <Decision v={v} />
              </td>
              <td>
                <div className="row" style={{ justifyContent: "flex-end" }}>
                  <Button size="sm" icon={<PlayCircle size={13} />} onClick={() => onReplay(v)} aria-label="Replay" />
                  <ExportMenu versionId={v.id} tlp={v.tlp} />
                  {isLead && isRecallable(v.state) && (
                    <Button size="sm" variant="ghost" onClick={() => onRecall(v)}>
                      Recall
                    </Button>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function VersionLink({ v }: { v: Version }): ReactElement {
  return (
    <>
      <Link to={`/versions/${v.id}`} className="row" style={{ gap: 6 }}>
        <TtpKey k={v.key} />{" "}
        <span className="ellipsis" style={{ maxWidth: 260 }}>
          {v.title}
        </span>{" "}
        <b>v{v.number}</b>
      </Link>
      {v.change_note && (
        <div className="muted small ellipsis" style={{ maxWidth: 380 }}>
          {v.change_note}
        </div>
      )}
    </>
  );
}

/** Management's decision: accepted, returned (with the feedback), or recalled (with the reason). */
function Decision({ v }: { v: Version }): ReactElement {
  return (
    <>
      {v.state === "accepted" && (
        <>
          Accepted {ago(v.accepted_at)}
          {v.accepted_by_name && <div className="muted tiny">{v.accepted_by_name}</div>}
        </>
      )}
      {v.returned_at && (
        <div className="muted">
          Returned {ago(v.returned_at)}
          {v.return_feedback ? `: ${v.return_feedback}` : ""}
        </div>
      )}
      {v.recall_reason && <div className="muted">Recalled: {v.recall_reason}</div>}
    </>
  );
}
