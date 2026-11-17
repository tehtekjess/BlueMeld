import type { ReactElement } from "react";
import { useSearchParams } from "react-router-dom";
import { useLabels } from "@shared/auth";
import { Tabs } from "@shared/ui/Tabs";
import { PageHead } from "./common/PageHead";
import { AllTtpReports } from "./queue/AllTtpReports";
import { parseQueueFilter } from "./queue/group";
import { ReviewQueue } from "./queue/ReviewQueue";

/** The review queue and the full TTP report list share one page (`?view=all`). */
export function Queue(): ReactElement {
  const [params, setParams] = useSearchParams();
  const view = params.get("view") === "all" ? "all" : "queue";
  const labels = useLabels();
  return (
    <div className="page">
      <PageHead
        title="TTP reports"
        sub={
          view === "queue"
            ? `Submitted TTP reports across ${labels.workspaces.toLowerCase() || "workspaces"}, oldest first. Open one to review it.`
            : "Every TTP report in the organization, newest activity first."
        }
      />
      <div style={{ marginBottom: 12 }}>
        <Tabs
          value={view}
          onChange={(v) => setParams(v === "all" ? { view: "all" } : {})}
          tabs={[
            { value: "queue", label: "Review queue" },
            { value: "all", label: "All TTP reports" },
          ]}
        />
      </div>
      {view === "queue" ? (
        <ReviewQueue initialFilter={parseQueueFilter(params.get("filter"))} />
      ) : (
        <AllTtpReports initialStatus={params.get("status") || ""} />
      )}
    </div>
  );
}
