import type { ReactElement } from "react";
import { Trophy } from "lucide-react";
import { useLabels } from "@shared/auth";
import { TeamBadge } from "@shared/teams";
import type { TeamGroup } from "@shared/types";
import { cx } from "@shared/ui/cx";
import { duration } from "./duration";

interface ScoreboardProps {
  teams: TeamGroup[];
  tlpFiltered: boolean;
}

/** What each team delivered to Management; a row with listed reports jumps to that team's section. */
export function Scoreboard({ teams, tlpFiltered }: ScoreboardProps): ReactElement {
  const labels = useLabels();
  const teamWord = (labels.workspace || "team").toLowerCase();
  return (
    <section className="panel">
      <div className="panel-head">
        <Trophy size={16} className="muted" />
        <h3>Scoreboard</h3>
        <span className="spacer" />
        <span className="small muted">what each {teamWord} has delivered to you</span>
      </div>
      <div className="table-wrap">
        <table className="table mg-score">
          <thead>
            <tr>
              <th>{labels.workspace || "Team"}</th>
              <th>Report keys</th>
              <th className="num">Received</th>
              <th className="num">Awaiting your decision</th>
              <th className="num">Accepted</th>
              <th className="num">Sent back</th>
              <th className="num">Median time to accept</th>
            </tr>
          </thead>
          <tbody>
            {teams.map((g) => (
              <ScoreRow key={g.team.id} g={g} />
            ))}
          </tbody>
        </table>
      </div>
      <div className="panel-pad small muted mg-score-note">
        <b>Received</b>: reports the {labels.intel_cell || "Intel cell"} forwarded to you. <b>Sent back</b>: versions
        you returned or asked to update. <b>Time to accept</b>: from the {teamWord}'s first submission to your
        acceptance.
        {tlpFiltered && " The TLP filter narrows the awaiting and accepted columns only."}
      </div>
    </section>
  );
}

function ScoreRow({ g }: { g: TeamGroup }): ReactElement {
  const listed = g.awaiting_decision.length + g.accepted.length > 0;
  const jump = (): void => {
    if (listed) document.getElementById(`team-${g.team.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  return (
    <tr
      className={cx(listed && "clickable")}
      tabIndex={listed ? 0 : undefined}
      onClick={jump}
      onKeyDown={(e) => {
        if (e.key === "Enter") jump();
      }}
    >
      <td>
        <TeamBadge team={g.team} />
      </td>
      <td className="mono small">{g.team.code}-T…</td>
      <td className="num">{g.received}</td>
      <td className="num">
        {g.awaiting_decision.length ? <b>{g.awaiting_decision.length}</b> : <span className="faint">0</span>}
      </td>
      <td className="num">{g.accepted.length}</td>
      <td className="num">{g.returned || <span className="faint">0</span>}</td>
      <td className="num nowrap">{duration(g.median_to_accept_s)}</td>
    </tr>
  );
}
