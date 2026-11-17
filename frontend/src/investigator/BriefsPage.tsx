import type { ReactElement } from "react";
import { Link, useParams } from "react-router-dom";
import type { UseQueryResult } from "@tanstack/react-query";
import { Users } from "lucide-react";
import { useLabels } from "@shared/auth";
import { ago, fmtTime } from "@shared/format";
import type { TeamBrief } from "@shared/types";
import { Empty } from "@shared/ui/Empty";
import { QueryState } from "@shared/ui/QueryState";
import { Tlp } from "@shared/ui/Tlp";
import { useTeamBriefs } from "./data";

/** The Intel cell's actor briefs, as a team reads them: the latest published brief of each actor, within the
 * reader's clearance, with the techniques it covers, so the team hunts with the adversary in mind (SPEC 2.12). */
export function BriefsPage(): ReactElement {
  const labels = useLabels();
  const briefs = useTeamBriefs();
  const cell = labels.intel_cell || "Intel cell";
  return (
    <div className="page" style={{ maxWidth: 980 }}>
      <div className="page-head">
        <div className="titles">
          <h1>Actor briefs</h1>
          <div className="sub">
            What the {cell} knows of each threat actor: its latest brief, and the techniques the reports behind it show.
            Look for these on your own network.
          </div>
        </div>
      </div>
      <BriefList briefs={briefs} cell={cell} />
    </div>
  );
}

/** The briefs, or why there are none to show. */
function BriefList({ briefs, cell }: { briefs: UseQueryResult<TeamBrief[]>; cell: string }): ReactElement {
  if (!briefs.data) return <QueryState query={briefs} errorTitle="Could not load the actor briefs" />;
  if (!briefs.data.length)
    return (
      <Empty icon={<Users size={28} />} title="No briefs yet">
        The {cell} hasn't published a brief you can read.
      </Empty>
    );
  return (
    <div className="stack">
      {briefs.data.map((b) => (
        <BriefCard key={b.id} b={b} />
      ))}
    </div>
  );
}

/** One actor's latest brief: who, which version, its TLP and when, the change, the text and the techniques. */
function BriefCard({ b }: { b: TeamBrief }): ReactElement {
  const { wsId = "" } = useParams();
  return (
    <article className="panel" aria-label={b.threat_actor.name}>
      <div className="panel-head row-wrap">
        <h2 className="h3">{b.threat_actor.name}</h2>
        <span className="badge">{b.threat_actor.kind}</span>
        {b.threat_actor.aliases.length > 0 && (
          <span className="muted small">also {b.threat_actor.aliases.join(", ")}</span>
        )}
      </div>
      <div className="panel-pad stack">
        <div className="row-wrap small">
          <span>Brief v{b.number}</span>
          <Tlp tlp={b.tlp} />
          <span className="muted" title={fmtTime(b.published_at)}>
            published {ago(b.published_at)}
          </span>
          {b.change_note && <span className="muted">· {b.change_note}</span>}
        </div>
        <p style={{ whiteSpace: "pre-wrap", margin: 0 }}>{b.brief_text}</p>
        {b.techniques.length > 0 && (
          <div>
            <div className="section-title">Techniques</div>
            <ul className="row-wrap" style={{ listStyle: "none", padding: 0, margin: 0 }}>
              {b.techniques.map((t) => (
                <li key={t.id}>
                  <Link className="chip" to={`/w/${wsId}/attack/${t.id}`}>
                    {t.id}
                    {t.name ? ` ${t.name}` : ""}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </article>
  );
}
