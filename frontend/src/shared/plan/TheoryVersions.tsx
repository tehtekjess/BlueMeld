import type { ReactElement } from "react";
import { Button } from "../ui/Button";
import { Modal } from "../ui/Modal";
import { QueryView } from "../ui/QueryView";
import { byWhen } from "./bits";
import { useTheoryVersions, type PlanKey } from "./data";

/** The working theory and every earlier version, newest first, each with who wrote it and when. */
export function TheoryVersions({
  planKey,
  wsId,
  onClose,
}: {
  planKey: PlanKey;
  wsId: string;
  onClose: () => void;
}): ReactElement {
  const versions = useTheoryVersions(planKey, wsId, true);
  return (
    <Modal
      title="Versions of the working theory"
      onClose={onClose}
      wide
      footer={<Button onClick={onClose}>Close</Button>}
    >
      <QueryView query={versions} errorTitle="Could not load the earlier versions">
        {(rows) => (
          <ol className="plan-versions" aria-label="Versions, newest first">
            {rows.map((v) => (
              <li key={v.id} className="plan-version">
                <div className="plan-version-head">
                  {v.state === "current" && <span className="badge badge-ok">Current</span>}
                  <span className="plan-meta">
                    {byWhen(v.by, v.at)}
                    {v.decided_by && ` · approved by ${byWhen(v.decided_by, v.decided_at)}`}
                  </span>
                </div>
                <p className="plan-version-text">{v.text}</p>
              </li>
            ))}
          </ol>
        )}
      </QueryView>
    </Modal>
  );
}
