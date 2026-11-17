import type { ReactElement } from "react";
import { useParams } from "react-router-dom";
import { LoadError } from "@shared/ui/LoadError";
import { queryFailed } from "@shared/ui/QueryState";
import { Loading } from "@shared/ui/Loading";
import { useVersionEditor } from "./version/useVersionEditor";
import { VersionCheck } from "./version/VersionCheck";

/** The Intel lead's version check for one TTP report: everything that becomes the immutable
 * version (management text, TLP, change note, event descriptions for management, released
 * evidence) with the unwaivable check list, a diff against the previous version, and a
 * replay preview. */
export function VersionEditor(): ReactElement {
  const { id = "" } = useParams();
  // keyed by the report, so unsaved version-check edits on one report never carry over to another
  return <VersionCheckPage key={id} id={id} />;
}

function VersionCheckPage({ id }: { id: string }): ReactElement {
  const ed = useVersionEditor(id);
  const { draftQ, ttp } = ed;
  if (queryFailed(draftQ))
    return (
      <div className="page">
        <LoadError error={draftQ.error} onRetry={() => draftQ.refetch()} title="Could not load the version draft" />
      </div>
    );
  if (queryFailed(ttp))
    return (
      <div className="page">
        <LoadError error={ttp.error} onRetry={() => ttp.refetch()} title="Could not load the TTP report" />
      </div>
    );
  if (!draftQ.data || !ttp.data) return <Loading />;
  return <VersionCheck id={id} t={ttp.data} d={draftQ.data} ed={ed} />;
}
