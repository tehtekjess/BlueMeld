import { useState, type ReactElement } from "react";
import { useSearchParams } from "react-router-dom";
import { Users } from "lucide-react";
import { useLabels, useMe } from "@shared/auth";
import { RequirementsSummary } from "@shared/requirements/RequirementsSummary";
import type { ManagementDashboard, Version } from "@shared/types";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { Seg } from "@shared/ui/Seg";
import { ActorSection } from "./dashboard/ActorSection";
import { DashboardStats } from "./dashboard/DashboardStats";
import { SkippedReport, type Skipped } from "./dashboard/skipped";
import { SkippedNotice } from "./dashboard/SkippedNotice";
import { TeamView } from "./dashboard/TeamView";
import { mk, useDashboard } from "./data";
import { TlpChips } from "./TlpChips";
import { WeekBars } from "./WeekBars";

/** Management's front page: one section per threat actor (pending reports first), or per team
 * with a scoreboard of what each team has delivered. */
export function DashboardPage(): ReactElement {
  const labels = useLabels();
  const { data, isLoading, error, refetch } = useDashboard();
  const [params, setParams] = useSearchParams();
  const byTeam = params.get("by") === "team";
  const [tlp, setTlp] = useState<string[]>([]);
  const [skipped, setSkipped] = useState<Skipped[]>([]);
  if (error && !data)
    return (
      <div className="page mg-page">
        <LoadError error={error} title="Could not load the dashboard" onRetry={() => refetch()} />
      </div>
    );
  if (isLoading || !data) return <Loading />;
  const keep = (v: Version): boolean => !tlp.length || tlp.includes(v.tlp);
  const teamWord = (labels.workspace || "team").toLowerCase();

  return (
    <div className="page mg-page">
      <div className="page-head">
        <DashboardTitles byTeam={byTeam} teamWord={teamWord} />
        <div className="row-wrap" style={{ gap: 10 }}>
          <Seg
            value={byTeam ? "team" : "actor"}
            onChange={(v) => setParams(v === "team" ? { by: "team" } : {}, { replace: true })}
            options={[
              { value: "actor", label: "By threat actor" },
              { value: "team", label: `By ${teamWord}` },
            ]}
          />
          <TlpChips counts={data.tlp_counts} value={tlp} onChange={setTlp} />
        </div>
      </div>

      <RequirementsSummary listKey={mk.requirements} />
      <DashboardStats data={data} awaiting={data.awaiting_decision.filter(keep).length} />
      <SkippedNotice skipped={skipped} />
      <SkippedReport.Provider value={setSkipped}>
        <DashboardGroups data={data} byTeam={byTeam} tlpFiltered={tlp.length > 0} keep={keep} />
      </SkippedReport.Provider>

      <section className="panel">
        <div className="panel-head">
          <h3>Reports forwarded per week</h3>
        </div>
        <div className="panel-pad">
          <WeekBars data={data.versions_over_time} />
        </div>
      </section>
    </div>
  );
}

interface DashboardTitlesProps {
  byTeam: boolean;
  /** The organization's word for a team, in lower case ("blue team"). */
  teamWord: string;
}

function DashboardTitles({ byTeam, teamWord }: DashboardTitlesProps): ReactElement {
  const me = useMe();
  const labels = useLabels();
  return (
    <div className="titles">
      <h1>Dashboard</h1>
      <div className="sub">
        {me.org.name} · attack techniques reported by the teams and reviewed by the {labels.intel_cell || "Intel cell"},{" "}
        {byTeam ? `by ${teamWord}` : "grouped by threat actor"}
      </div>
    </div>
  );
}

interface DashboardGroupsProps {
  data: ManagementDashboard;
  byTeam: boolean;
  tlpFiltered: boolean;
  /** The TLP filter: whether a version is shown. */
  keep: (v: Version) => boolean;
}

/** The reports, by team or by threat actor, at the selected TLP levels. */
function DashboardGroups({ data, byTeam, tlpFiltered, keep }: DashboardGroupsProps): ReactElement {
  const labels = useLabels();
  const narrow = <G extends { awaiting_decision: Version[]; accepted: Version[] }>(g: G): G => ({
    ...g,
    awaiting_decision: g.awaiting_decision.filter(keep),
    accepted: g.accepted.filter(keep),
  });
  if (byTeam) return <TeamView teams={data.teams.map(narrow)} tlpFiltered={tlpFiltered} />;
  const groups = data.actors.map(narrow).filter((g) => g.awaiting_decision.length || g.accepted.length);
  if (groups.length === 0)
    return (
      <Empty
        icon={<Users size={28} />}
        title={tlpFiltered ? "No reports at the selected TLP levels" : "No reports yet"}
      >
        Reports appear here, grouped by threat actor, as soon as the {labels.intel_cell || "Intel cell"} forwards them.
      </Empty>
    );
  return (
    <>
      {groups.map((g) => (
        <ActorSection key={g.actor?.id || "none"} g={g} />
      ))}
    </>
  );
}
