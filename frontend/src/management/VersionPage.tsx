import { useState, type ReactElement } from "react";
import { useParams } from "react-router-dom";
import type { VersionDetail } from "@shared/types";
import { Empty } from "@shared/ui/Empty";
import { Loading } from "@shared/ui/Loading";
import { BackLink } from "./BackLink";
import { isNotFound, useVersion } from "./data";
import { PageUnavailable } from "./PageUnavailable";
import { ReplayOverlay } from "./ReplayOverlay";
import { DecisionPanel } from "./version/DecisionPanel";
import { VersionComments } from "./version/VersionComments";
import { VersionDialogs, type VersionDialogKind } from "./version/VersionDialogs";
import { VersionHeader } from "./version/VersionHeader";
import { VersionHistory } from "./version/VersionHistory";
import { VersionNotices } from "./version/VersionNotices";
import { VersionPivots } from "./version/VersionPivots";
import { VersionReplay } from "./version/VersionReplay";
import { VersionReport } from "./version/VersionReport";

/** A TTP report version: what happened, the decision, the history, and pivots to the live
 * investigation and the threat actor. */
export function VersionPage(): ReactElement {
  const { id } = useParams();
  // keyed by the version, so one version's dialogs and unsaved comment never carry over to another's
  return <VersionView key={id} id={id} />;
}

function VersionView({ id }: { id: string | undefined }): ReactElement {
  const { data: v, isLoading, error, refetch } = useVersion(id);
  const [replay, setReplay] = useState(false);
  const [dialog, setDialog] = useState<VersionDialogKind | null>(null);

  if (isLoading) return <Loading />;
  // a failed refetch keeps the report on screen; a refusal (superseded, above clearance) does not
  if (!v || isNotFound(error))
    return (
      <PageUnavailable
        backTo="/versions"
        backLabel="Reports"
        error={error}
        errorTitle="Could not load this report"
        onRetry={() => refetch()}
      >
        <Empty title="This report is not available">It may be above your TLP clearance or no longer exist.</Empty>
      </PageUnavailable>
    );

  const commentInv = commentInvestigation(v);
  return (
    <div className="page mg-page mg-version">
      <BackLink to="/versions" label="Reports" />
      <VersionHeader v={v} />
      <VersionNotices v={v} />

      <div className="mg-vgrid">
        <aside className="mg-vside">
          <DecisionPanel v={v} onDialog={setDialog} />
          <VersionPivots v={v} />
          <VersionHistory v={v} />
        </aside>

        <main className="mg-vmain">
          <VersionReport v={v} onReplay={() => setReplay(true)} />
          <VersionComments v={v} commentInv={commentInv} onSuggest={() => setDialog("suggest")} />
        </main>
      </div>

      {replay && (
        <ReplayOverlay onClose={() => setReplay(false)}>
          <VersionReplay v={v} onClose={() => setReplay(false)} />
        </ReplayOverlay>
      )}
      <VersionDialogs v={v} dialog={dialog} commentInv={commentInv} onClose={() => setDialog(null)} />
    </div>
  );
}

/** The investigation Management's comments go to: the report's own, else the first shared one. */
function commentInvestigation(v: VersionDetail): string | null {
  return v.investigations.find((i) => i.id === v.investigation_id)?.id || v.investigations[0]?.id || null;
}
