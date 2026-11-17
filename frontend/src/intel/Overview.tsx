import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "@shared/api";
import { useLabels } from "@shared/auth";
import { LoadError } from "@shared/ui/LoadError";
import { queryFailed } from "@shared/ui/QueryState";
import { Loading } from "@shared/ui/Loading";
import { PageHead } from "./common/PageHead";
import { useActionRequests, useReviewQueue } from "./data";
import { ik } from "./keys";
import { OldestInQueue } from "./overview/OldestInQueue";
import { overviewTiles, tileClass, type OverviewData } from "./overview/tiles";
import { UrgentRequests } from "./overview/UrgentRequests";

/** The Intel cell's landing page: counts that open the screens behind them, urgent requests and the
 * oldest reports in the queue. */
export function Overview(): ReactElement {
  const labels = useLabels();
  const ov = useQuery({ queryKey: ik.overview, queryFn: () => api.get<OverviewData>("/intel/overview") });
  const queue = useReviewQueue();
  const raised = useActionRequests("raised");
  if (queryFailed(ov))
    return (
      <div className="page">
        <LoadError
          error={ov.error}
          onRetry={() => ov.refetch()}
          title={`Could not load the ${labels.intel_cell} overview`}
        />
      </div>
    );
  if (!ov.data) return <Loading />;
  return (
    <div className="page">
      <PageHead
        title={labels.intel_cell}
        sub={`Vet every TTP report before it reaches ${labels.management}, curate actors and IOCs, and endorse action requests fast.`}
      />
      <div className="grid-stats" style={{ marginBottom: 18 }}>
        {overviewTiles(ov.data, labels).map((t) => (
          <Link key={t.label} to={t.to} className={tileClass(t)}>
            <div className="n">{t.n}</div>
            <div className="l">{t.label}</div>
          </Link>
        ))}
      </div>
      <div className="intel-two">
        <UrgentRequests raised={raised} />
        <OldestInQueue queue={queue} />
      </div>
    </div>
  );
}
