import type { ReactElement } from "react";
import { useNavigate } from "react-router-dom";
import { GitMerge } from "lucide-react";
import { useLabels } from "@shared/auth";
import { ago } from "@shared/format";
import { Button } from "@shared/ui/Button";
import { ActorBadge } from "@shared/ttp/ActorBadge";
import type { ThreatActor } from "@shared/types";
import { CurateButton } from "./CurateButton";

interface ActorCatalogTableProps {
  rows: ThreatActor[];
  /** Workspace names by id ("" when unknown). */
  wsName: (id: string | null) => string;
  onMerge: (a: ThreatActor) => void;
}

/** The actor catalog's rows: who each actor is, its report counts, and curate/merge actions. */
export function ActorCatalogTable({ rows, wsName, onMerge }: ActorCatalogTableProps): ReactElement {
  const labels = useLabels();
  const navigate = useNavigate();
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>Actor</th>
            <th>Kind</th>
            <th className="num">Reports</th>
            <th className="num">Accepted</th>
            <th className="num">With {labels.management}</th>
            <th>Updated</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((a) => (
            <ActorRow
              key={a.id}
              a={a}
              proposedBy={wsName(a.proposed_workspace_id) || "a team"}
              onOpen={() => navigate(`/actors/${a.id}`)}
              onMerge={() => onMerge(a)}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

const NO_COUNTS: NonNullable<ThreatActor["counts"]> = { reports: 0, accepted: 0, pending: 0 };

interface ActorRowProps {
  a: ThreatActor;
  /** The proposing workspace's name, shown for proposals. */
  proposedBy: string;
  onOpen: () => void;
  onMerge: () => void;
}

function ActorRow({ a, proposedBy, onOpen, onMerge }: ActorRowProps): ReactElement {
  const counts = a.counts ?? NO_COUNTS;
  return (
    <tr>
      <td style={{ minWidth: 260 }}>
        <ActorBadge actor={a} onClick={onOpen} />
        <ActorAbout a={a} proposedBy={proposedBy} />
      </td>
      <td className="nowrap small">
        {a.is_default ? "default" : a.kind}
        {a.attack_group_id && <div className="mono tiny muted">{a.attack_group_id}</div>}
      </td>
      <td className="num">{counts.reports}</td>
      <td className="num">{counts.accepted}</td>
      <td className="num">{counts.pending}</td>
      <td className="nowrap small muted">{ago(a.updated_at)}</td>
      <td>
        <div className="row" style={{ justifyContent: "flex-end" }}>
          {a.curation === "proposed" && <CurateButton actor={a} />}
          {!a.is_default && (
            <Button size="sm" variant="ghost" icon={<GitMerge size={13} />} onClick={onMerge}>
              Merge…
            </Button>
          )}
        </div>
      </td>
    </tr>
  );
}

/** Aliases, who proposed it, and the description, under the actor's badge. */
function ActorAbout({ a, proposedBy }: { a: ThreatActor; proposedBy: string }): ReactElement {
  return (
    <>
      {a.aliases.length > 0 && <div className="muted tiny">aka {a.aliases.join(", ")}</div>}
      {a.curation === "proposed" && <div className="muted tiny">proposed by {proposedBy}</div>}
      {a.description && (
        <div className="muted small ellipsis" style={{ maxWidth: 440 }}>
          {a.description}
        </div>
      )}
    </>
  );
}
