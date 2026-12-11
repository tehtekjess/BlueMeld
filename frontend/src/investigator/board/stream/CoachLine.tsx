// The person's coach above the composer (SPEC Part 9): "The coach is answering your question…" while their last
// question is being answered (they can't ask another meanwhile), else what the coach answers from (a model or the
// question bank, their choice when a model may answer) and how many model answers they have left.
import { useId, type ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import { api } from "@shared/api";
import { toastError } from "@shared/toast";
import type { CoachSource, CoachStatus } from "@shared/types";
import { Seg } from "@shared/ui/Seg";
import { Spinner } from "@shared/ui/Spinner";
import { qk, useMyCoach } from "../../data";

const SOURCES: { value: CoachSource; label: string }[] = [
  { value: "model", label: "Model" },
  { value: "bank", label: "Question bank" },
];

/** How many model answers the person has left: "7 of 10 model answers left this hour · 42 of 50 today". */
export function allowanceText(a: CoachStatus["allowance"]): string {
  const parts: string[] = [];
  if (a.per_hour) parts.push(`${String(Math.max(0, a.per_hour - a.used_hour))} of ${String(a.per_hour)} this hour`);
  if (a.per_day) parts.push(`${String(Math.max(0, a.per_day - a.used_day))} of ${String(a.per_day)} today`);
  return parts.length ? `Model answers left: ${parts.join(" · ")}` : "No limit on model answers";
}

/** Where the question being answered was asked, when it isn't this board: another board, or a team's plan (which has
 * no board). */
function whereAsked(busy: CoachStatus["busy"], invId: string): string {
  if (!busy) return "";
  if (busy.investigation_id === null) return " on a team's plan";
  return busy.investigation_id === invId ? "" : " on another board";
}

function Busy({ status, invId }: { status: CoachStatus; invId: string }): ReactElement {
  return (
    <div className="coach-line busy" role="status">
      <Spinner size={12} />
      <span>
        The coach is answering your question{whereAsked(status.busy, invId)}… You can ask again once it has answered.
      </span>
    </div>
  );
}

/** The person's coach, above the composer. */
export function CoachLine({ invId }: { invId: string }): ReactElement | null {
  const qc = useQueryClient();
  const labelId = useId();
  const { status, busy } = useMyCoach();
  if (!status || status.paused) return null;
  if (busy) return <Busy status={status} invId={invId} />;
  // A read of the status in flight would land after the choice and switch it back, so it is cancelled first (and
  // any started while the choice was saved, before it is shown).
  const cancelReads = (): Promise<void> => qc.cancelQueries({ queryKey: qk.coachStatus });
  const choose = (source: CoachSource): void => {
    cancelReads()
      .then(() => api.put<CoachStatus>("/me/coach", { source }))
      .then(async (next) => {
        await cancelReads();
        qc.setQueryData(qk.coachStatus, next);
      })
      .catch(toastError);
  };
  return (
    <div className="coach-line">
      <Sparkles size={12} className="coach-line-icon" />
      {status.model_available ? (
        <>
          <span className="muted" id={labelId}>
            Coach answers from
          </span>
          <Seg value={status.source} options={SOURCES} onChange={choose} labelledBy={labelId} />
          <span className="muted">
            {status.source === "model" ? allowanceText(status.allowance) : "No model is asked"}
          </span>
        </>
      ) : (
        <span className="muted">The coach answers from the question bank.</span>
      )}
    </div>
  );
}
