// The TTP drawer's body: the report as a form or step by step (editable here) or as a view, with its
// review feedback, the Intel cell's zone, its versions and its discussion.
import type { ReactElement } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { History } from "lucide-react";
import { isNotFound } from "@shared/api";
import { TTPView } from "@shared/ttp/TTPView";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { queryFailed } from "@shared/ui/QueryState";
import { ago } from "@shared/format";
import type { TTPReport } from "@shared/types";
import { useSystemPanel } from "../../systems/context";
import { useBoardCtx } from "../ctx";
import { GapsBlock } from "./GapsBlock";
import { IntelZone } from "./IntelZone";
import { isElsewhere, lockedReason } from "./status";
import { TTPComments } from "./TTPComments";
import { TTPForm } from "./TTPForm";
import { TTPSteps } from "./TTPSteps";
import type { DrawerActions } from "./useDrawerActions";
import type { ReportSteps } from "./useReportLayout";
import { VersionsBlock } from "./VersionsBlock";

/** What the reviewer said when they returned the report. */
function ReturnedBanner({ t }: { t: TTPReport }): ReactElement | null {
  const f = t.returned_feedback;
  if (t.raw_status !== "returned" || !f) return null;
  return (
    <div className="returned-banner">
      <div className="row" style={{ gap: 8 }}>
        <b>Returned by {f.stage_label}</b>
        {f.version && <span className="badge">v{f.version}</span>}
        <span className="muted small">{ago(f.at)}</span>
      </div>
      {f.feedback && <p>{f.feedback}</p>}
      {f.questions.length > 0 && (
        <ol>
          {f.questions.map((x, i) => (
            <li key={i}>{x}</li>
          ))}
        </ol>
      )}
      <div className="muted small">Fix what they asked, then submit again.</div>
    </div>
  );
}

/** Why the report is read-only here; for another board's report, the way there. */
function LockedCallout({ t }: { t: TTPReport }): ReactElement | null {
  const b = useBoardCtx();
  const reason = lockedReason(t, b, {
    intel: b.labels.intel_cell || "Intel cell",
    management: b.labels.management || "Management",
  });
  if (!reason) return null;
  const elsewhere = isElsewhere(t, b);
  const home = t.investigations.find((i) => i.id === t.investigation_id);
  return (
    <div className="callout callout-info small">
      <History size={14} /> <span className="grow">{reason}</span>
      {elsewhere && (
        <Button
          size="sm"
          onClick={() =>
            b.adjacency.hop({ id: t.investigation_id, number: home?.number ?? 0, title: home?.title ?? "" }, t.id)
          }
        >
          Go there
        </Button>
      )}
    </div>
  );
}

interface ReportProps {
  t: TTPReport;
  editable: boolean;
  actions: DrawerActions;
  /** Step by step: the step state; the full form when null. */
  steps: ReportSteps | null;
}

/** The editable report: step by step, or the full form with the gaps under it. */
function EditableReport({ t, actions, steps }: Omit<ReportProps, "editable">): ReactElement {
  if (steps) return <TTPSteps t={t} actions={actions} steps={steps} />;
  return (
    <>
      <TTPForm t={t} track={actions.track} />
      <GapsBlock t={t} blockers={actions.blockers} onCheck={() => void actions.check()} />
    </>
  );
}

function Report({ t, editable, actions, steps }: ReportProps): ReactElement {
  const systemPanel = useSystemPanel();
  return (
    <>
      <ReturnedBanner t={t} />
      <LockedCallout t={t} />
      {editable ? (
        <EditableReport t={t} actions={actions} steps={steps} />
      ) : (
        <>
          {t.title ? <h3 className="drawer-title">{t.title}</h3> : null}
          <TTPView ttp={t} audience="team" onSystem={systemPanel.open} hide={["assessment"]} />
        </>
      )}
      <IntelZone t={t} />
      <VersionsBlock id={t.id} />
      <TTPComments t={t} />
    </>
  );
}

export interface TTPDrawerBodyProps {
  q: UseQueryResult<TTPReport>;
  /** The team can edit the report here: the form instead of the view. */
  editable: boolean;
  actions: DrawerActions;
  /** Step by step: the step state; the full form when null. */
  steps: ReportSteps | null;
}

export function TTPDrawerBody({ q, editable, actions, steps }: TTPDrawerBodyProps): ReactElement {
  // a report that is gone says so; any other failed refetch keeps the report on screen
  if (isNotFound(q.error))
    return <Empty title="TTP report not found">It may have been withdrawn or moved with a merge.</Empty>;
  if (queryFailed(q))
    return <LoadError error={q.error} onRetry={() => q.refetch()} title="Could not load this TTP report" />;
  if (!q.data) return <Loading />;
  return <Report t={q.data} editable={editable} actions={actions} steps={steps} />;
}
