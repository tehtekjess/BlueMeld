import type { ReactElement } from "react";
import { useLabels } from "@shared/auth";
import { DiffTable } from "@shared/ui/DiffTable";
import { Empty } from "@shared/ui/Empty";
import { Loading } from "@shared/ui/Loading";
import { QueryState, type QueryLike } from "@shared/ui/QueryState";
import type { TTPSnapshot, Version, VersionDetail } from "@shared/types";
import { VersionState } from "../common/VersionState";
import { versionDiff, type DraftText } from "./diff";

interface ChangesPanelProps {
  /** The previous version; null when this is the first. */
  previous: Version | null;
  /** The previous version's details; Try again refetches them. */
  prevQ: QueryLike<VersionDetail>;
  /** The snapshot of the version being prepared. */
  snap: TTPSnapshot;
  draft: DraftText;
}

/** What changes from the previous version to the one being prepared. */
export function ChangesPanel({ previous, prevQ, snap, draft }: ChangesPanelProps): ReactElement | null {
  const labels = useLabels();
  const prev = prevQ.data;
  if (!previous) return null;
  if (!prev) return prevQ.isError ? <PreviousLoadError number={previous.number} prevQ={prevQ} /> : <Loading />;
  const rows = versionDiff(prev, snap, draft, labels.management);
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>
          Changes since v{prev.number} <VersionState state={prev.state} />
        </h3>
        {prev.return_feedback && (
          <span className="muted small">
            {labels.management} returned it: {prev.return_feedback}
          </span>
        )}
        {prev.recall_reason && <span className="muted small">Recalled: {prev.recall_reason}</span>}
      </div>
      {rows.length ? (
        <DiffTable rows={rows} heads={{ label: "Field", from: `v${prev.number}`, to: "This version" }} />
      ) : (
        <Empty title={`Nothing has changed since v${prev.number}`}>
          Write the change note to explain why you are forwarding again.
        </Empty>
      )}
    </section>
  );
}

/** The panel when the previous version could not be loaded: why, with Try again. */
function PreviousLoadError({ number, prevQ }: { number: number; prevQ: QueryLike<VersionDetail> }): ReactElement {
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Changes since v{number}</h3>
      </div>
      <QueryState query={prevQ} errorTitle="Could not load the previous version" />
    </section>
  );
}
