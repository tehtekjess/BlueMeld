// A team's plan in the Intel console and Management (SPEC 2.21): the team picked at the top, then its plan as the team
// sees it, with what the reader may do there. The area gives the query keys, so its own live topic reloads them.
import { useEffect, type ReactElement, type ReactNode } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { ClipboardList } from "lucide-react";
import { useLabels } from "@shared/auth";
import type { RequirementsKey } from "@shared/requirements/data";
import { useTeams } from "@shared/teams";
import type { Team } from "@shared/types";
import { Empty } from "@shared/ui/Empty";
import { QueryView } from "@shared/ui/QueryView";
import { AddToPlan } from "./AddToPlan";
import { teamsWaiting, usePlansWaiting, type PlanKey } from "./data";
import type { PlanSource } from "./listData";
import { TeamPlan } from "./TeamPlan";
import { YourQuestions } from "./YourQuestions";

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

/** How often the plan's hypotheses, and their tactics' counts of TTP reports, are read again: no live message tells
 * these areas that a team drafted a report. */
const REPORT_COUNTS_POLL_MS = 30_000;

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
        {(teams) => <PlanOfTeam teams={teams} {...props} />}
      </QueryView>
    </div>
  );
}

function PlanOfTeam({ teams, planKey, listKey, waitingKey }: AreaPlanPageProps & { teams: Team[] }): ReactElement {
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
  const source: PlanSource | undefined = team && {
    planKey: planKey(team.id),
    listKey,
    team: { id: team.id, name: team.name },
  };
  // the plan and its button have the team's own key, so an editor or a dialog left open doesn't carry over to the next
  return (
    <>
      <PlanHead
        team={team}
        teams={teams}
        waitingKey={waitingKey}
        yours={source && <YourQuestions key={source.team.id} source={source} />}
      >
        {source && <AddToPlan key={source.team.id} source={source} />}
      </PlanHead>
      {source ? <TeamPlan key={source.team.id} source={source} pollMs={REPORT_COUNTS_POLL_MS} /> : <TeamGone />}
    </>
  );
}

interface TeamPickerProps {
  team: Team | undefined;
  teams: Team[];
  waitingKey: PlanKey;
}

interface PlanHeadProps extends TeamPickerProps {
  /** The reader's own questions, after what the page is. */
  yours: ReactNode;
  /** The page's button. */
  children: ReactNode;
}

/** The title with whose plan it is, the team picker when there are several, and the page's button. */
function PlanHead({ team, teams, waitingKey, yours, children }: PlanHeadProps): ReactElement {
  const one = (useLabels().workspace || "Team").toLowerCase();
  return (
    <div className="page-head">
      <div className="titles">
        <h1>Plan{team && <span className="muted"> · {team.name}</span>}</h1>
        <div className="sub">
          {team ? `What this ${one} thinks is happening, and what it knows.` : `Choose a ${one} to open its plan.`}
          {yours}
        </div>
      </div>
      {teams.length > 1 && <TeamPicker team={team} teams={teams} waitingKey={waitingKey} />}
      {children}
    </div>
  );
}

/** Every team by name, marking each whose plan has a change waiting for a decision; choosing one opens its plan. The
 * whole name of the open one is its tooltip, as a long one is cut. */
function TeamPicker({ team, teams, waitingKey }: TeamPickerProps): ReactElement {
  const labels = useLabels();
  const navigate = useNavigate();
  const waiting = teamsWaiting(usePlansWaiting(waitingKey).data);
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
