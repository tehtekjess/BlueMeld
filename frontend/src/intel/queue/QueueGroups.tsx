import type { ReactElement } from "react";
import { ActorBadge } from "@shared/ttp/ActorBadge";
import { TtpTable } from "../common/TtpTable";
import type { Group, GroupBy } from "./group";

interface QueueGroupsProps {
  groups: Group[];
  groupBy: GroupBy;
}

/** The grouped queue: a panel per group, a table per sub-group. */
export function QueueGroups({ groups, groupBy }: QueueGroupsProps): ReactElement {
  return (
    <div className="col" style={{ gap: 14 }}>
      {groups.map((g) => (
        <section key={g.key} className="panel queue-group">
          <div className="panel-head">
            <h3 className="row" style={{ gap: 8 }}>
              {groupBy === "actor" ? <ActorBadge actor={g.actor} /> : g.label} <span className="badge">{g.count}</span>
            </h3>
          </div>
          {g.sub.map((s) => (
            <div key={s.key} className="queue-sub">
              <div className="queue-sub-head small">
                {groupBy === "workspace" ? <ActorBadge actor={s.actor} size="sm" /> : <b>{s.label}</b>}
                <span className="muted">{s.rows.length}</span>
              </div>
              <TtpTable rows={s.rows} showWorkspace={false} showActor={false} />
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
