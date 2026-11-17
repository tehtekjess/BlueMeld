import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { ago } from "@shared/format";
import { Empty } from "@shared/ui/Empty";
import type { QueryLike } from "@shared/ui/QueryState";
import { QueryView } from "@shared/ui/QueryView";
import { ActorBadge } from "@shared/ttp/ActorBadge";
import { TechniqueLabel } from "@shared/ttp/TechniqueLabel";
import { TtpKey } from "@shared/ttp/TtpKey";
import type { IntelTTPRow } from "@shared/types";
import { WITH_INTEL } from "../constants";

/** Reports listed, oldest first. */
const OLDEST_SHOWN = 6;

/** The Overview's panel of the oldest reports in the review `queue` that are with the Intel cell. */
export function OldestInQueue({ queue }: { queue: QueryLike<IntelTTPRow[]> }): ReactElement {
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Oldest in the queue</h3>
        <Link to="/queue" className="small">
          Queue <ArrowRight size={12} />
        </Link>
      </div>
      <QueryView query={queue} errorTitle="Could not load the review queue">
        {(rows) => <OldestList waiting={rows.filter((t) => WITH_INTEL.has(t.status))} />}
      </QueryView>
    </section>
  );
}

function OldestList({ waiting }: { waiting: IntelTTPRow[] }): ReactElement {
  if (!waiting.length) return <Empty title="The queue is empty" />;
  return (
    <ul className="intel-list">
      {waiting.slice(0, OLDEST_SHOWN).map((t) => (
        <li key={t.id}>
          <div className="grow" style={{ minWidth: 0 }}>
            <Link to={`/t/${t.id}`} className="row" style={{ gap: 6 }}>
              <TtpKey k={t.key} /> <span className="ellipsis">{t.title}</span>
            </Link>
            <div className="muted small row-wrap" style={{ gap: 6 }}>
              <TechniqueLabel t={t.technique} attackId={t.attack_id} />
              <span>
                · {t.workspace_name} · submitted {ago(t.submitted_at)}
              </span>
              {t.held && <span className="badge badge-warn">held</span>}
            </div>
          </div>
          <ActorBadge actor={t.threat_actor} size="sm" />
        </li>
      ))}
    </ul>
  );
}
