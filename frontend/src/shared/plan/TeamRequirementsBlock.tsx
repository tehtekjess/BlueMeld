import type { ReactElement } from "react";
import { useLabels } from "../auth";
import { plural } from "../format";
import { useTeamRequirements, type RequirementsKey } from "../requirements/data";
import { statusBadge, statusLabel } from "../requirements/words";
import { QueryView } from "../ui/QueryView";
import { PlanBlock } from "./PlanBlock";

/** What Management needs to know, as a team reads it on its plan: each requirement in order with where it stands.
 * (Why it matters and its answer come with a later step.) */
export function TeamRequirementsBlock({ listKey }: { listKey: RequirementsKey }): ReactElement {
  const labels = useLabels();
  const q = useTeamRequirements(listKey);
  const live = (q.data ?? []).filter((r) => r.status !== "closed");
  const answered = live.filter((r) => r.status === "answered").length;
  return (
    <PlanBlock
      id="requirements"
      title={`What ${labels.management} needs to know`}
      summary={live.length ? `${plural(live.length, "requirement")} · ${answered} answered` : undefined}
    >
      <QueryView query={q} errorTitle="Could not load the requirements">
        {() =>
          live.length === 0 ? (
            <p className="plan-none">No requirements yet. {labels.management} sets them.</p>
          ) : (
            <ol className="plan-req-list" aria-label="Requirements">
              {live.map((r, i) => (
                <li key={r.id} className="plan-req-row">
                  <span className="plan-req-n">{i + 1}</span>
                  <span className="plan-req-text">
                    {r.text} <span className={statusBadge(r.status)}>{statusLabel(r)}</span>
                  </span>
                </li>
              ))}
            </ol>
          )
        }
      </QueryView>
    </PlanBlock>
  );
}
