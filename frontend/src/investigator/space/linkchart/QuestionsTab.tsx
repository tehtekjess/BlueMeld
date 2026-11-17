import { useState, type ReactElement } from "react";
import { Button } from "@shared/ui/Button";
import { QueryView } from "@shared/ui/QueryView";
import type { ChartCtx } from "./chartCtx";
import { AskQuestionForm } from "./questions/AskQuestionForm";
import { QuestionFilters } from "./questions/QuestionFilters";
import {
  anchorKey,
  anchorOptions,
  countByStatus,
  filterQuestions,
  type AnchorOption,
  type ForFilter,
  type StatusFilter,
} from "./questions/filtering";
import { QuestionList } from "./questions/QuestionList";
import { ReturnedQuestionsList } from "./questions/ReturnedQuestionsList";
import { useAskQuestion } from "./questions/useAskQuestion";
import { useQuestionAudience } from "./questions/useQuestionAudience";
import { useReturnedQuestions } from "./questions/useReturnedQuestions";

interface QuestionsTabProps {
  ctx: ChartCtx;
  /** Show only the questions about this anchor key; empty for all. */
  anchor: string;
  setAnchor: (a: string) => void;
  /** The anchor the Ask form is open for (empty for the first choice), or null when it is closed. */
  asking: string | null;
  setAsking: (a: string | null) => void;
}

/** The mind map's Questions tab: ask, filter and answer the team's questions, and track returned ones. */
export function QuestionsTab({ ctx, anchor, setAnchor, asking, setAsking }: QuestionsTabProps): ReactElement {
  const { userId, cell, teamName, isLead } = useQuestionAudience(ctx.wsId);
  const [status, setStatus] = useState<StatusFilter>("open");
  const [forWhom, setForWhom] = useState<ForFilter>("all");
  const anchors = anchorOptions(ctx.data);
  const draft = useAskQuestion(ctx, {
    asking,
    anchors,
    onAsked: () => {
      setAsking(null);
      setStatus("open");
    },
  });
  const returned = useReturnedQuestions(ctx);
  const list = filterQuestions(ctx.questions, { status, forWhom, anchor, userId });
  return (
    <>
      <div className="lc-sec">
        <h3>
          Questions
          <span className="spacer" />
          {!ctx.readOnly && (
            <Button size="sm" variant="primary" onClick={() => setAsking(asking === null ? anchor || "" : null)}>
              {asking === null ? "Ask a question" : "Close"}
            </Button>
          )}
        </h3>
        {asking !== null && !ctx.readOnly && (
          <AskQuestionForm draft={draft} anchors={anchors} teamName={teamName} cell={cell} />
        )}
        <QuestionFilters
          status={status}
          setStatus={setStatus}
          forWhom={forWhom}
          setForWhom={setForWhom}
          counts={countByStatus(ctx.questions)}
          teamName={teamName}
          cell={cell}
        />
        {anchor && <AnchorFilter ctx={ctx} anchor={anchor} anchors={anchors} onClear={() => setAnchor("")} />}
      </div>
      <QuestionList ctx={ctx} list={list} anchor={anchor} teamName={teamName} userId={userId} isLead={isLead} />
      {!ctx.readOnly && (
        <QueryView
          query={returned.query}
          errorTitle="Could not load the questions reviews sent back"
          loadingLabel="Loading the questions reviews sent back…"
        >
          {() => <ReturnedQuestionsList pending={returned.pending} onAdd={returned.add} />}
        </QueryView>
      )}
    </>
  );
}

/** "About <what>  Show all": the anchor the list is filtered to. */
function AnchorFilter({
  ctx,
  anchor,
  anchors,
  onClear,
}: {
  ctx: ChartCtx;
  anchor: string;
  anchors: readonly AnchorOption[];
  onClear: () => void;
}): ReactElement {
  const label =
    anchors.find(([v]) => v === anchor)?.[1] || ctx.questions.find((q) => anchorKey(q) === anchor)?.anchor.label;
  return (
    <div className="row small" style={{ gap: 6 }}>
      <span className="muted">About</span>
      <b>{label}</b>
      <button type="button" className="lc-back" onClick={onClear}>
        Show all
      </button>
    </div>
  );
}
