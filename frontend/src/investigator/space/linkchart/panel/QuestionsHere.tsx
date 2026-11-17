import type { ReactElement } from "react";
import { plural } from "@shared/format";
import { Button } from "@shared/ui/Button";
import { QueryView } from "@shared/ui/QueryView";
import { questionsQuery, type ChartCtx } from "../chartCtx";
import { questionsAbout } from "./panelText";

/**
 * A details panel's Questions section: how many are open about `anchor`, and the first one. While the
 * questions load it shows a spinner, and if they failed, why, with Try again.
 */
export function QuestionsHere({ ctx, anchor }: { ctx: ChartCtx; anchor: string }): ReactElement {
  return (
    <div className="lc-sec">
      <h3>
        Questions
        <span className="spacer" />
        {!ctx.readOnly && (
          <Button size="sm" onClick={() => ctx.ask(anchor)}>
            Ask
          </Button>
        )}
      </h3>
      <QueryView
        query={questionsQuery(ctx)}
        errorTitle="Could not load the questions"
        loadingLabel="Loading the questions…"
      >
        {() => <QuestionsSummary ctx={ctx} anchor={anchor} />}
      </QueryView>
    </div>
  );
}

/** The open questions about `anchor` and the first one, or that nobody has asked yet. */
function QuestionsSummary({ ctx, anchor }: { ctx: ChartCtx; anchor: string }): ReactElement {
  const qs = questionsAbout(ctx, anchor);
  const open = qs.filter((q) => q.status === "open").length;
  const first = qs[0];
  if (!first) return <div className="small muted">No questions yet.</div>;
  return (
    <button type="button" className="lc-card" onClick={() => ctx.showQuestions(anchor)}>
      <span className="small">
        <b>{plural(open, "open question")}</b>
        {qs.length > open ? <span className="muted"> · {qs.length - open} answered or closed</span> : null}
      </span>
      <span className="tiny muted">{first.text}</span>
    </button>
  );
}
