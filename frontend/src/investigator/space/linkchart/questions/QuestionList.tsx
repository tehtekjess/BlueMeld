import type { ReactElement } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@shared/api";
import { QuestionCard, type QuestionCardProps } from "@shared/questions/QuestionCard";
import { useRequirementNames } from "@shared/requirements/data";
import type { Evidence, Question } from "@shared/types";
import { QueryState } from "@shared/ui/QueryState";
import { QueryView } from "@shared/ui/QueryView";
import { qk } from "../../../data";
import { questionsQuery, type ChartCtx } from "../chartCtx";
import { anchorSelection } from "./filtering";

/** A question card that offers the board's evidence when the question about a board is answered; the
 * answer form says so while the evidence loads, or why it failed. */
function BoardQuestion(props: QuestionCardProps): ReactElement {
  const onBoard = props.q.anchor.kind === "investigation" && props.q.status === "open";
  const ev = useQuery({
    queryKey: qk.evidence(props.q.anchor.id),
    queryFn: () => api.get<Evidence[]>(`/investigations/${props.q.anchor.id}/evidence`),
    enabled: onBoard,
  });
  const evidence =
    props.q.anchor.kind === "investigation"
      ? (ev.data ?? [])
          .filter((e) => !e.tombstoned_at)
          .map((e) => ({ id: e.id, caption: e.caption || e.filename || "evidence" }))
      : undefined;
  const evidenceStatus = onBoard ? (
    <QueryState query={ev} errorTitle="Could not load the board's evidence" loadingLabel="Loading the evidence…" />
  ) : undefined;
  return <QuestionCard {...props} evidence={evidence} evidenceStatus={evidenceStatus} />;
}

interface QuestionListProps {
  ctx: ChartCtx;
  list: readonly Question[];
  /** Filtering by an anchor: the cards are highlighted. */
  anchor: string;
  teamName: string;
  userId: string;
  isLead: boolean;
}

/** The filtered questions; while they load a spinner, and a failed load an error with Try again, not an empty list. */
export function QuestionList(props: QuestionListProps): ReactElement {
  return (
    <QueryView
      query={questionsQuery(props.ctx)}
      errorTitle="Could not load the questions"
      loadingLabel="Loading the questions…"
    >
      {() => <Questions {...props} />}
    </QueryView>
  );
}

function Questions({ ctx, list, anchor, teamName, userId, isLead }: QuestionListProps): ReactElement {
  const requirement = useRequirementNames(qk.requirements);
  if (!list.length) return <div className="small muted">No questions here.</div>;
  return (
    <>
      {list.map((q) => (
        <BoardQuestion
          key={q.id}
          q={q}
          teamName={teamName}
          highlight={!!anchor}
          canRemove={q.asked_by.id === userId || isLead}
          readOnly={ctx.readOnly}
          // a question about the team itself (the Intel cell's, to several teams) has nothing on the chart to show
          onAnchor={q.anchor.kind === "workspace" ? undefined : (x) => ctx.select(anchorSelection(x))}
          onChanged={() => ctx.refresh()}
          requirement={requirement(q.requirement_id)}
        />
      ))}
    </>
  );
}
