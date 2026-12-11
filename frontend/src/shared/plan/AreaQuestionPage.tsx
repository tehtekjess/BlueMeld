// The investigation plan of a question on a team's plan, in the Intel console and Management (SPEC 2.21).
import type { ReactElement } from "react";
import { useParams } from "react-router-dom";
import { useLabels } from "@shared/auth";
import { useTeams } from "@shared/teams";
import type { Team } from "@shared/types";
import { QueryView } from "@shared/ui/QueryView";
import { areaSource, type AreaKeys } from "./areaSource";
import { InvestigationPlanPage } from "./InvestigationPlanPage";
import { TeamGone } from "./TeamGone";

/** `/plan/:wsId/:pqId`: a question on that team's plan. */
export function AreaQuestionPage(keys: AreaKeys): ReactElement {
  const noun = useLabels().workspaces.toLowerCase() || "teams";
  return (
    <QueryView query={useTeams()} errorTitle={`Could not load the ${noun}`}>
      {(teams) => <QuestionOfTeam teams={teams} {...keys} />}
    </QueryView>
  );
}

function QuestionOfTeam({ teams, ...keys }: AreaKeys & { teams: readonly Team[] }): ReactElement {
  const { wsId, pqId = "" } = useParams();
  const team = teams.find((t) => t.id === wsId);
  if (!team)
    return (
      <div className="page plan-page">
        <TeamGone />
      </div>
    );
  return <InvestigationPlanPage key={pqId} source={areaSource(team, keys)} pqId={pqId} />;
}
