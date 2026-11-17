import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { queryFailed } from "@shared/ui/QueryState";
import { Loading } from "@shared/ui/Loading";
import { ActorBadge } from "@shared/ttp/ActorBadge";
import { CompletenessMeter } from "@shared/ttp/CompletenessMeter";
import { TechniqueLabel } from "@shared/ttp/TechniqueLabel";
import { TtpKey } from "@shared/ttp/TtpKey";
import { TtpStatusPill } from "@shared/ttp/TtpStatusPill";
import { useBoardTtps } from "../common/stream/data";

/** The board's TTP reports, each linking to its review. */
export function TtpList({ invId }: { invId: string }): ReactElement {
  const ttps = useBoardTtps(invId);
  if (queryFailed(ttps))
    return <LoadError error={ttps.error} onRetry={() => ttps.refetch()} title="Could not load the TTP reports" />;
  if (ttps.isLoading) return <Loading />;
  const rows = ttps.data ?? [];
  if (!rows.length) return <Empty title="No TTP reports on this board yet" />;
  return (
    <ul className="gap-list">
      {rows.map((t) => (
        <li key={t.id}>
          <div className="row-wrap" style={{ gap: 6 }}>
            <TtpKey k={t.key} />
            <Link to={`/t/${t.id}`} className="grow ellipsis">
              {t.title}
            </Link>
            {t.status_label && <TtpStatusPill status={t.status_label} />}
          </div>
          <div className="row-wrap small" style={{ gap: 8 }}>
            <TechniqueLabel attackId={t.attack_id} name={t.technique_name} tactic={t.tactic} />
            <ActorBadge actor={t.threat_actor} size="sm" />
          </div>
          {t.completeness && <CompletenessMeter c={t.completeness} compact />}
        </li>
      ))}
    </ul>
  );
}
