import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, GitMerge, Pencil } from "lucide-react";
import { actorColor, ago } from "@shared/format";
import { Button } from "@shared/ui/Button";
import type { ThreatActor } from "@shared/types";
import { CurateButton } from "./CurateButton";

/** What kind of actor this is, in words. */
function kindText(a: ThreatActor): string {
  if (a.is_default) return "Default actor for unattributed activity";
  return a.kind === "named" ? "Named actor" : "Activity cluster";
}

interface ActorHeaderProps {
  a: ThreatActor;
  /** The proposing workspace's name, shown for proposals. */
  proposedBy: string;
  onEdit: () => void;
  onMerge: () => void;
}

/** The actor page's title: back link, name and colour, what it is, and its actions. */
export function ActorHeader({ a, proposedBy, onEdit, onMerge }: ActorHeaderProps): ReactElement {
  return (
    <div className="page-head">
      <div className="titles">
        <Link to="/actors" className="row small" style={{ gap: 4 }}>
          <ArrowLeft size={13} /> Threat actors
        </Link>
        <h1 className="row" style={{ gap: 10 }}>
          <span className="actor-dot big" style={{ background: actorColor(a.id, a.is_default) }} />
          {a.name}
          {a.curation === "proposed" && <span className="badge badge-outline">proposed by {proposedBy}</span>}
        </h1>
        <div className="sub row-wrap">
          <span>{kindText(a)}</span>
          {a.attack_group_id && <span className="mono">· {a.attack_group_id}</span>}
          {a.aliases.length > 0 && <span>· aka {a.aliases.join(", ")}</span>}
          <span>· updated {ago(a.updated_at)}</span>
        </div>
      </div>
      <div className="row-wrap">
        {a.curation === "proposed" && <CurateButton actor={a} size="md" />}
        <Button icon={<Pencil size={14} />} onClick={onEdit}>
          Edit
        </Button>
        {!a.is_default && (
          <Button icon={<GitMerge size={14} />} onClick={onMerge}>
            Merge…
          </Button>
        )}
      </div>
    </div>
  );
}
