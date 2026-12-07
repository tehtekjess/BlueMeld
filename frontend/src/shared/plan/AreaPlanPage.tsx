// A team's plan in the Intel console and Management (SPEC 2.21): the team picked at the top, then its plan as the team
// sees it, with what the reader may do there. The area gives the query keys, so its own live topic reloads them.
import { useEffect, type ReactElement } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { ClipboardList } from "lucide-react";
import { useLabels } from "@shared/auth";
import type { RequirementsKey } from "@shared/requirements/data";
import { useTeams } from "@shared/teams";
import type { Team } from "@shared/types";
import { Empty } from "@shared/ui/Empty";
import { QueryView } from "@shared/ui/QueryView";
import { usePlansWaiting, type PlanKey } from "./data";
import { PlanRequirements } from "./PlanRequirements";
import { PlanTop } from "./PlanTop";

/** Where this browser keeps the team whose plan it opened last, so Plans opens on it again. */
const LAST_TEAM = "bluemeld.plan.ws";

function lastTeam(): string | null {
  try {
    return localStorage.getItem(LAST_TEAM);
  } catch {
    return null; // storage blocked: open the first team
  }
}

function rememberTeam(id: string): void {
  try {
    localStorage.setItem(LAST_TEAM, id);
  } catch {
    // storage blocked: the next visit opens the first team
  }
}

interface AreaPlanPageProps {
  /** A team's plan under this area's query keys. */
  planKey: (wsId: string) => PlanKey;
  /** This area's requirements list. */
  listKey: RequirementsKey;
  /** The teams with a change waiting, under this area's query keys. */
  waitingKey: PlanKey;
}

/** `/plan` opens the team whose plan this browser opened last, else the first; `/plan/:wsId` is that team's plan. */
export function AreaPlanPage(props: AreaPlanPageProps): ReactElement {
  const labels = useLabels();
  const noun = labels.workspaces.toLowerCase() || "teams";
  return (
    <div className="page plan-page">
      <QueryView query={useTeams()} errorTitle={`Could not load the ${noun}`}>
        {(teams) => <TeamPlan teams={teams} {...props} />}
      </QueryView>
    </div>
  );
}

function TeamPlan({ teams, planKey, listKey, waitingKey }: AreaPlanPageProps & { teams: Team[] }): ReactElement {
  const { wsId } = useParams();
  const team = teams.find((t) => t.id === wsId);
  useEffect(() => {
    if (team) rememberTeam(team.id);
  }, [team]);
  const [first] = teams;
  if (!first) return <NoTeams />;
  if (!wsId) {
    const opened = teams.find((t) => t.id === lastTeam()) ?? first;
    return <Navigate to={`/plan/${opened.id}`} replace />;
  }
  return (
    <>
      <PlanHead team={team} teams={teams} waitingKey={waitingKey} />
      {team ? (
        // a team's own key, so an editor or a dialog left open doesn't carry over to the next team
        <PlanTop
          key={team.id}
          planKey={planKey(team.id)}
          wsId={team.id}
          between={<PlanRequirements listKey={listKey} team={{ id: team.id, name: team.name }} />}
        />
      ) : (
        <TeamGone />
      )}
    </>
  );
}

interface PlanHeadProps {
  team: Team | undefined;
  teams: Team[];
  waitingKey: PlanKey;
}

/** The title with whose plan it is, and the team picker when there are several. */
function PlanHead({ team, teams, waitingKey }: PlanHeadProps): ReactElement {
  const one = (useLabels().workspace || "Team").toLowerCase();
  return (
    <div className="page-head">
      <div className="titles">
        <h1>Plan{team && <span className="muted"> · {team.name}</span>}</h1>
        <div className="sub">
          {team ? `What this ${one} thinks is happening, and what it knows.` : `Choose a ${one} to open its plan.`}
        </div>
      </div>
      {teams.length > 1 && <TeamPicker team={team} teams={teams} waitingKey={waitingKey} />}
    </div>
  );
}

/** Every team by name, marking each whose working theory has a change waiting for a decision; choosing one opens its
 * plan. The whole name of the open one is its tooltip, as a long one is cut. */
function TeamPicker({ team, teams, waitingKey }: PlanHeadProps): ReactElement {
  const labels = useLabels();
  const navigate = useNavigate();
  const waiting = new Set(usePlansWaiting(waitingKey).data?.theory ?? []);
  const one = labels.workspace || "Team";
  return (
    <select
      className="select plan-team-pick"
      value={team?.id ?? ""}
      onChange={(e) => void navigate(`/plan/${e.target.value}`)}
      aria-label={one}
      title={team?.name}
    >
      {!team && <option value="">Choose a {one.toLowerCase()}</option>}
      {teams.map((t) => (
        <option key={t.id} value={t.id}>
          {waiting.has(t.id) ? `${t.name} · change waiting` : t.name}
        </option>
      ))}
    </select>
  );
}

function NoTeams(): ReactElement {
  const labels = useLabels();
  const many = labels.workspaces || "Teams";
  return (
    <div className="panel">
      <Empty icon={<ClipboardList size={28} />} title={`No ${many.toLowerCase()} yet`}>
        Each {(labels.workspace || "team").toLowerCase()} has a plan. It appears here once the admin adds one.
      </Empty>
    </div>
  );
}

/** A link to a team that isn't in this incident (removed, or mistyped). */
function TeamGone(): ReactElement {
  const one = (useLabels().workspace || "team").toLowerCase();
  return (
    <div className="panel">
      <Empty title="Plan not found">
        That {one} isn't in this incident. <Link to="/plan">Open another {one}'s plan</Link>.
      </Empty>
    </div>
  );
}
