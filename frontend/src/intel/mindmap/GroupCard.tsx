import type { ReactElement } from "react";
import { useLabels } from "@shared/auth";
import { plural } from "@shared/format";
import { typeLabel } from "@shared/observables/labels";
import type { Campaign, ChartObservable } from "@shared/types";
import { BoardList } from "./BoardList";
import { CampaignEditor } from "./CampaignEditor";
import { campaignTheory, type MindMapGroup } from "./model";

/** The name of a group the team has not named. */
const UNNAMED_GROUP = "Unnamed group";

interface GroupCardProps {
  group: MindMapGroup;
  /** The team whose mind map it is. */
  wsId: string;
}

/** A connected group of a team's boards: its campaign when it is named (confidence, state, suspected actor,
 * theory, and who named it), its boards, and the observables that join them. The Intel cell names a group as a
 * campaign here, or edits or forgets one (SPEC 4.8). */
export function GroupCard({ group, wsId }: GroupCardProps): ReactElement {
  const { campaign } = group;
  const name = campaign?.name ?? UNNAMED_GROUP;
  return (
    <article className="panel" aria-label={name}>
      <div className="panel-head mm-group-head">
        <b>{name}</b>
        {campaign && <CampaignBadges c={campaign} closed={group.closed} />}
        <span className="muted small">{plural(group.boards.length, "board")}</span>
      </div>
      {campaign && <Authors c={campaign} />}
      {campaign && <Theory c={campaign} />}
      <div className="panel-pad">
        <CampaignEditor wsId={wsId} group={group} />
      </div>
      <div className="mm-group-body">
        <div>
          <div className="section-title">Boards</div>
          <BoardList boards={group.boards} />
        </div>
        <div>
          <div className="section-title">Joined by</div>
          <ObservableList observables={group.observables} />
        </div>
      </div>
    </article>
  );
}

/** The campaign's confidence, whether it is open, and its suspected actor. */
function CampaignBadges({ c, closed }: { c: Campaign; closed: boolean }): ReactElement {
  return (
    <>
      <span className="badge badge-intel">{c.confidence}</span>
      {closed ? <span className="badge">closed</span> : <span className="badge badge-ok">open</span>}
      {c.threat_actor && <span className="small">Suspected actor: {c.threat_actor.name}</span>}
    </>
  );
}

/** Who named the campaign and wrote its theory: the team, or the Intel cell. */
function Authors({ c }: { c: Campaign }): ReactElement {
  const labels = useLabels();
  const who = (a: Campaign["created_by"]): string =>
    `${a.name ?? "someone"} (${a.cell === "intel" ? labels.intel_cell || "Intel cell" : "the team"})`;
  return (
    <div className="muted small panel-pad" style={{ paddingBottom: 0 }}>
      Named by {who(c.created_by)}
      {c.theory_by && <> · theory by {who(c.theory_by)}</>}
    </div>
  );
}

/** What the team thinks is happening, as its mind map shows it; nothing while there is no theory. */
function Theory({ c }: { c: Campaign }): ReactElement | null {
  const labels = useLabels();
  const theory = campaignTheory(c, labels.intel_cell || "Intel cell");
  if (!theory) return null;
  return (
    <div className="mm-theory">
      <div className="section-title">What the team thinks is happening · {theory.source}</div>
      <p className="mm-theory-text">{theory.text}</p>
    </div>
  );
}

/** The observables that join the group's boards, as "type: value"; a group joined only by people's links has none. */
function ObservableList({ observables }: { observables: readonly ChartObservable[] }): ReactElement {
  if (!observables.length) return <div className="small muted mm-none">Links set by people</div>;
  return (
    <ul className="plain-list">
      {observables.map((o) => (
        <li key={o.id} className="small">
          <span className="muted">{typeLabel(o.type)}:</span> <span className="mono">{o.value}</span>
        </li>
      ))}
    </ul>
  );
}
