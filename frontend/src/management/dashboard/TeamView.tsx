import type { ReactElement } from "react";
import { Users } from "lucide-react";
import { useLabels } from "@shared/auth";
import { plural } from "@shared/format";
import { TeamBadge, teamColor } from "@shared/teams";
import type { TeamGroup } from "@shared/types";
import { Empty } from "@shared/ui/Empty";
import { AcceptedBlock } from "./AcceptedBlock";
import { AwaitingBlock } from "./AwaitingBlock";
import { Scoreboard } from "./Scoreboard";

interface TeamViewProps {
  teams: TeamGroup[];
  /** The TLP filter is on: the scoreboard says which columns it narrows. */
  tlpFiltered: boolean;
}

/** By team: a scoreboard of what each team delivered, then each team's reports. */
export function TeamView({ teams, tlpFiltered }: TeamViewProps): ReactElement {
  const labels = useLabels();
  if (!teams.length)
    return <Empty icon={<Users size={28} />} title={`No ${(labels.workspaces || "teams").toLowerCase()} yet`} />;
  return (
    <>
      <Scoreboard teams={teams} tlpFiltered={tlpFiltered} />
      {teams
        .filter((g) => g.awaiting_decision.length || g.accepted.length)
        .map((g) => (
          <TeamSection key={g.team.id} g={g} />
        ))}
    </>
  );
}

function TeamSection({ g }: { g: TeamGroup }): ReactElement {
  return (
    <section id={`team-${g.team.id}`} className="panel mg-actor" style={{ borderTopColor: teamColor(g.team.color) }}>
      <header className="mg-actor-head">
        <div className="mg-actor-id">
          <TeamBadge team={g.team} size="md" />
          <span className="muted small">
            reports <span className="mono">{g.team.code}-T…</span> · {plural(g.received, "report")} received
          </span>
        </div>
      </header>
      <div className="mg-actor-main">
        <AwaitingBlock versions={g.awaiting_decision} subject={`from ${g.team.name}`} showTeam={false} />
        <AcceptedBlock versions={g.accepted} showTeam={false} />
      </div>
    </section>
  );
}
