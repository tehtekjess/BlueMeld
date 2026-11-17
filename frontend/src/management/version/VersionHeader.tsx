import type { ReactElement } from "react";
import { useNavigate } from "react-router-dom";
import { useLabels } from "@shared/auth";
import { fmtTime, fmtUtc } from "@shared/format";
import { TeamBadge } from "@shared/teams";
import { ActorBadge } from "@shared/ttp/ActorBadge";
import { TechniqueLabel } from "@shared/ttp/TechniqueLabel";
import { TtpKey } from "@shared/ttp/TtpKey";
import type { VersionDetail } from "@shared/types";
import { Tlp } from "@shared/ui/Tlp";
import { StateBadge } from "../StateBadge";
import { plainTitle } from "../titles";

/** The version's team, key, TLP, state, title, technique, actor, and who forwarded and accepted it. */
export function VersionHeader({ v }: { v: VersionDetail }): ReactElement {
  const nav = useNavigate();
  const actor = v.threat_actor;
  return (
    <header className="mg-vhead">
      <div className="row-wrap">
        <TeamBadge workspaceId={v.workspace_id} name={v.workspace_name} size="md" />
        <TtpKey k={v.key} />
        <Tlp tlp={v.tlp} />
        <StateBadge state={v.state} />
        <span className="muted small">
          version {v.number}
          {!v.is_current && v.state !== "pending" ? " · a newer version exists" : ""}
        </span>
      </div>
      <h1>{plainTitle(v)}</h1>
      <div className="row-wrap">
        <TechniqueLabel t={v.technique} attackId={v.attack_id} tactic={v.snapshot.tactic} />
        <ActorBadge
          actor={actor}
          confidence={v.attribution_confidence}
          onClick={actor ? () => nav(`/actors/${actor.id}`) : undefined}
        />
        {v.first_seen && <span className="muted small">{fmtUtc(v.first_seen, v.snapshot.precision)}</span>}
      </div>
      <ForwardedLine v={v} />
    </header>
  );
}

/** Who forwarded the version and when, who accepted it, and the change note. */
function ForwardedLine({ v }: { v: VersionDetail }): ReactElement {
  const labels = useLabels();
  return (
    <div className="muted small">
      Forwarded by {v.created_by_name || `the ${labels.intel_cell || "Intel cell"}`} {fmtTime(v.created_at)}
      {v.accepted_at &&
        ` · accepted by ${v.accepted_by_name || labels.management || "Management"} ${fmtTime(v.accepted_at)}`}
      {v.change_note && ` · ${v.change_note}`}
    </div>
  );
}
