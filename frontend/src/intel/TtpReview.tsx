import { useState, type ReactElement } from "react";
import { useParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { errorText, isNotFound } from "@shared/api";
import { useLiveInvalidate } from "@shared/live";
import { Empty } from "@shared/ui/Empty";
import { QueryState } from "@shared/ui/QueryState";
import { useIsLead, useWorkspaces } from "./common/hooks";
import { ObservableModal } from "./common/ObservableModal";
import { ik, INTEL_TOPICS } from "./keys";
import { useTtpReport } from "./review/data";
import { ReportCallouts } from "./review/ReportCallouts";
import { ReportHeader } from "./review/ReportHeader";
import { ReviewBody, type ReviewTab } from "./review/ReviewBody";
import { ReviewModals, type ReviewModalKind } from "./review/ReviewModals";

/** The Intel review of one TTP report: the report itself, the origin investigation's stream,
 * and the Intel zone (claim, attribution, assessment, TLP, IOC vetting, return / hold / forward). */
export function TtpReview(): ReactElement {
  const { id = "" } = useParams();
  // keyed by the report, so unsaved Intel-zone edits on one report never carry over to another
  return <ReviewPage key={id} id={id} />;
}

function ReviewPage({ id }: { id: string }): ReactElement {
  const qc = useQueryClient();
  const isLead = useIsLead();
  const { name: wsName } = useWorkspaces();
  const q = useTtpReport(id);
  const t = q.data;
  useLiveInvalidate(t ? [INTEL_TOPICS.investigation(t.investigation_id)] : [], [
    ik.ttp(id),
    ik.board(t?.investigation_id),
  ]);
  // Declared before the early returns, so the page keeps its tab and dialogs while the report reloads.
  const [tab, setTab] = useState<ReviewTab>("report");
  const [modal, setModal] = useState<ReviewModalKind | null>(null);
  const [obs, setObs] = useState<string | null>(null);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ik.all });
    if (t) void qc.invalidateQueries({ queryKey: ik.board(t.investigation_id) });
  };

  if (isNotFound(q.error))
    return (
      <div className="page">
        <Empty title="TTP report not found">{errorText(q.error)}</Empty>
      </div>
    );
  if (!t)
    return (
      <div className="page">
        <QueryState query={q} errorTitle="Could not load this TTP report" />
      </div>
    );
  const workspaceName = wsName(t.workspace_id);

  return (
    <div className="reader">
      <ReportHeader t={t} id={id} isLead={isLead} workspaceName={workspaceName} onOpen={setModal} onClaimed={refresh} />
      <ReportCallouts t={t} isLead={isLead} />
      <ReviewBody t={t} id={id} isLead={isLead} tab={tab} onTab={setTab} onChanged={refresh} onObservable={setObs} />
      <ReviewModals
        modal={modal}
        t={t}
        id={id}
        isLead={isLead}
        workspaceName={workspaceName}
        onClose={() => setModal(null)}
        onDone={refresh}
      />
      {obs && <ObservableModal id={obs} onClose={() => setObs(null)} workspaceName={workspaceName} />}
    </div>
  );
}
