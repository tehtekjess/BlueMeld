import type { ReactElement } from "react";
import { plural } from "../format";
import { toast } from "../toast";
import type { PlanQuestion } from "../types";
import { Confirm } from "../ui/Confirm";
import type { QuestionDialogProps } from "./AnswerQuestionDialog";
import { useQuestionChanges } from "./questionData";
import { useInvestigationNoun, type InvestigationNoun } from "./useInvestigationNoun";

/** What becomes of the investigations that work it, of those the reader may open. */
function linksLost(count: number, noun: InvestigationNoun): string {
  if (count === 0) return "";
  const stay = count === 1 ? `${noun.one} that works it stays` : `${noun.many} that work it stay`;
  return ` The ${stay}, no longer linked to it.`;
}

/** ", with its answer and its 3 technical questions": what goes with it, and can't be had back. */
function goesWith({ answer, rows }: PlanQuestion): string {
  const parts = [answer && "its answer", rows > 0 && `its ${plural(rows, "technical question")}`].filter(Boolean);
  return parts.length === 0 ? "" : `, with ${parts.join(" and ")}`;
}

/** Asks before a question comes off the plan, saying that it is for good and for everyone. */
export function RemoveQuestion({ q, source, onClose }: QuestionDialogProps): ReactElement {
  const changes = useQuestionChanges(source.planKey, source.team.id);
  const noun = useInvestigationNoun();
  return (
    <Confirm
      title="Remove this question?"
      body={
        <>
          <p className="plan-details-answer">{q.text}</p>
          <p className="plan-meta">
            It is removed from the plan for good, for the whole team{goesWith(q)}.
            {linksLost(q.investigations.length, noun)}
            {q.change && ` ${q.change.by.name ?? "Someone"}'s change to it, waiting for approval, is declined.`}
          </p>
        </>
      }
      confirmLabel="Remove for good"
      danger
      onConfirm={async () => {
        await changes.remove(q.id);
        toast("Question removed");
      }}
      onClose={onClose}
    />
  );
}
