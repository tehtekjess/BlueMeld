import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import type { BoardHeader } from "@shared/types";
import { PlanSection } from "./PlanSection";

/** The board's written summaries, the team's assessment, the questions on the plan it serves, its links and where it
 * came from. */
export function SummaryTab({ h }: { h: BoardHeader }): ReactElement {
  const inv = h.investigation;
  return (
    <div className="col" style={{ gap: 14 }}>
      <section>
        <h3 className="rview-h">Technical summary</h3>
        <Prose text={inv.summary} missing="No summary yet." />
      </section>
      <section>
        <h3 className="rview-h">Summary for {h.labels.management || "Management"}</h3>
        <Prose text={inv.management_summary} missing="Not written." />
      </section>
      <section>
        <h3 className="rview-h">
          Team assessment {inv.assessment_confidence && <span className="badge">{inv.assessment_confidence}</span>}
        </h3>
        <Prose text={inv.assessment} missing="Not written." />
      </section>
      {h.workspace && <PlanSection h={h} team={h.workspace} />}
      <section>
        <h3 className="rview-h">
          Links <span className="badge">{h.links.length}</span>
        </h3>
        <BoardLinks links={h.links} />
      </section>
      <dl className="kv">
        <dt>Origin</dt>
        <dd>
          {inv.origin}
          {inv.origin_detail ? ` · ${inv.origin_detail}` : ""}
        </dd>
        <dt>Adjacent boards</dt>
        <dd>
          {h.adjacent_count} in the same {h.labels.workspace.toLowerCase() || "workspace"}
        </dd>
      </dl>
    </div>
  );
}

/** Text kept as written, or a muted note when there is none. */
function Prose({ text, missing }: { text: string | null | undefined; missing: string }): ReactElement {
  if (!text) return <div className="muted small">{missing}</div>;
  return <p style={{ whiteSpace: "pre-wrap" }}>{text}</p>;
}

function BoardLinks({ links }: { links: BoardHeader["links"] }): ReactElement {
  if (!links.length) return <div className="muted small">No linked boards.</div>;
  return (
    <ul className="gap-list">
      {links.map((l) => (
        <li key={l.id}>
          <span>
            <span className="badge badge-outline">{l.relation.replace(/_/g, " ")}</span>{" "}
            {l.other.id ? (
              <Link to={`/b/${l.other.id}`}>
                #{l.other.number} {l.other.title}
              </Link>
            ) : (
              l.other.title
            )}
          </span>
          {l.note && <span className="muted small">{l.note}</span>}
        </li>
      ))}
    </ul>
  );
}
