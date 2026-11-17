import { useId, type ReactElement, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router-dom";
import type { UseQueryResult } from "@tanstack/react-query";
import { ArrowLeft, GitFork } from "lucide-react";
import { errorText, isNotFound } from "@shared/api";
import { useLabels } from "@shared/auth";
import { useLiveInvalidate } from "@shared/live";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import { QueryState, queryFailed } from "@shared/ui/QueryState";
import type { ChartData } from "@shared/types";
import { useWorkspaces } from "./common/hooks";
import { BoardList } from "./mindmap/BoardList";
import { useTeamChart } from "./mindmap/data";
import { GroupCard } from "./mindmap/GroupCard";
import { readMindMap, type MindMapParts } from "./mindmap/model";
import { ik } from "./keys";

/** A team's mind map (its link chart): the campaigns named on it, its other connected groups, and the boards on
 * their own, with the observables that join them. The Intel cell names and edits campaigns and their theories here;
 * the boards' arrangement and links stay the team's. */
export function MindMap(): ReactElement {
  const { wsId = "" } = useParams();
  const { name } = useWorkspaces();
  const chart = useTeamChart(wsId);
  // the team's own changes (a campaign it names meanwhile) show at once, so a stale view never names it again
  useLiveInvalidate([`ws:${wsId}`], [ik.teamChart(wsId)]);
  return (
    <div className="page">
      <MindMapHead team={name(wsId)} />
      <MindMapBody chart={chart} wsId={wsId} />
    </div>
  );
}

/** Back, the title with the team's name and a read-only badge, and what the page shows. */
function MindMapHead({ team }: { team: string }): ReactElement {
  const navigate = useNavigate();
  return (
    <div className="page-head mm-head">
      <Button variant="ghost" size="sm" icon={<ArrowLeft size={15} />} aria-label="Back" onClick={() => navigate(-1)} />
      <div className="titles">
        <div className="row-wrap">
          <h1>Mind map{team && <span className="muted"> · {team}</span>}</h1>
        </div>
        <div className="sub">
          The team's mind map as the team sees it: its campaigns, the boards that connect, and the observables that join
          them. Name a group as a campaign, or write its theory; the team sees who did.
        </div>
      </div>
    </div>
  );
}

/** The mind map, or why there is none to show. */
function MindMapBody({ chart, wsId }: { chart: UseQueryResult<ChartData>; wsId: string }): ReactElement {
  const labels = useLabels();
  if (queryFailed(chart) && isNotFound(chart.error))
    return (
      <div className="panel">
        <Empty title="Mind map not found">{errorText(chart.error)}</Empty>
      </div>
    );
  if (!chart.data) return <QueryState query={chart} errorTitle="Could not load the mind map" />;
  if (!chart.data.boards.length)
    return (
      <div className="panel">
        <Empty
          icon={<GitFork size={28} />}
          title={`No ${(labels.investigations || "investigations").toLowerCase()} yet`}
        >
          The team's boards, and what connects them, appear here once it opens some.
        </Empty>
      </div>
    );
  return <MindMapSections parts={readMindMap(chart.data)} wsId={wsId} />;
}

/** The campaigns, then the other connected groups, then the boards on their own. */
function MindMapSections({ parts, wsId }: { parts: MindMapParts; wsId: string }): ReactElement {
  return (
    <>
      <MindMapSection title="Campaigns" shown={parts.campaigns.length > 0}>
        {parts.campaigns.map((g) => (
          <GroupCard key={g.id} group={g} wsId={wsId} />
        ))}
      </MindMapSection>
      <MindMapSection title="Connected groups" shown={parts.groups.length > 0}>
        {parts.groups.map((g) => (
          <GroupCard key={g.id} group={g} wsId={wsId} />
        ))}
      </MindMapSection>
      <MindMapSection title="Boards on their own" shown={parts.loose.length > 0}>
        <div className="panel panel-pad">
          <BoardList boards={parts.loose} />
        </div>
      </MindMapSection>
    </>
  );
}

interface MindMapSectionProps {
  title: string;
  /** Whether the section has anything to show; an empty one is left out. */
  shown: boolean;
  children: ReactNode;
}

/** One part of the mind map, named by its heading. */
function MindMapSection({ title, shown, children }: MindMapSectionProps): ReactElement | null {
  const headingId = useId();
  if (!shown) return null;
  return (
    <section className="mm-section" aria-labelledby={headingId}>
      <h2 id={headingId} className="section-title">
        {title}
      </h2>
      {children}
    </section>
  );
}
