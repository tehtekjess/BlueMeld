import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Check, Shuffle } from "lucide-react";
import { ago, fmtTime } from "@shared/format";
import { ActorBadge } from "@shared/ttp/ActorBadge";
import { TechniqueLabel } from "@shared/ttp/TechniqueLabel";
import { TtpKey } from "@shared/ttp/TtpKey";
import { TeamBadge } from "@shared/teams";
import type { Version } from "@shared/types";
import { cx } from "@shared/ui/cx";
import { Tlp } from "@shared/ui/Tlp";
import { StateBadge } from "./StateBadge";
import { plainTitle } from "./titles";

interface VersionLineProps {
  v: Version;
  showActor?: boolean;
  showTeam?: boolean;
  /** A tighter row without the management summary. */
  compact?: boolean;
}

/** One TTP report version as a list row: the team that filed it, key, title, technique, actor,
 * TLP, state. */
export function VersionLine({ v, showActor = true, showTeam = true, compact }: VersionLineProps): ReactElement {
  return (
    <Link to={`/v/${v.id}`} className={cx("mg-row", compact && "compact")}>
      <div className="mg-row-main">
        <div className="mg-row-title">
          {showTeam && <TeamBadge workspaceId={v.workspace_id} name={v.workspace_name} />} <TtpKey k={v.key} />{" "}
          {plainTitle(v)}
          <span className="mg-vnum">v{v.number}</span>
        </div>
        <VersionMeta v={v} showActor={showActor} />
        {!compact && v.management_text && <div className="small mg-row-note">{v.management_text}</div>}
      </div>
      <div className="mg-row-side">
        <RowTime v={v} />
        <ArrowRight size={16} className="faint" />
      </div>
    </Link>
  );
}

/** "accepted … ago" or "forwarded … ago", with that same time in full on hover. */
function RowTime({ v }: { v: Version }): ReactElement {
  const accepted = v.state === "accepted" && v.accepted_at ? v.accepted_at : null;
  const at = accepted ?? v.created_at;
  return (
    <span className="small muted" title={fmtTime(at)}>
      {accepted ? "accepted" : "forwarded"} {ago(at)}
    </span>
  );
}

/** Technique, TLP, state, actor, and whether the version moved actors or was acknowledged. */
function VersionMeta({ v, showActor }: { v: Version; showActor: boolean }): ReactElement {
  return (
    <div className="mg-row-meta">
      <TechniqueLabel t={v.technique} attackId={v.attack_id} />
      <Tlp tlp={v.tlp} />
      <StateBadge state={v.state} />
      {showActor && <ActorBadge actor={v.threat_actor} confidence={v.attribution_confidence} size="sm" />}
      {v.reattributed_from && (
        <span className="badge badge-info" title={v.change_note}>
          <Shuffle size={11} /> moved from {v.reattributed_from.name}
        </span>
      )}
      {v.acknowledged && (
        <span className="badge badge-ok">
          <Check size={11} /> acknowledged
        </span>
      )}
    </div>
  );
}
