import { useState, type ReactElement } from "react";
import { useLabels } from "@shared/auth";
import { plural } from "@shared/format";
import type { ChartBoard } from "@shared/types";
import { Button } from "@shared/ui/Button";
import { QueryView } from "@shared/ui/QueryView";
import { questionsQuery, type ChartCtx } from "../chartCtx";
import { CandidateCampaigns } from "./CandidateCampaigns";
import { SuggestionCard } from "./SuggestionCard";

/** Boards that link to nothing listed before "Show all": a big chart can have dozens. */
const LOOSE_LISTED = 5;

/** The side panel with nothing selected: candidate campaigns, what needs attention, and the questions. */
export function Overview({ ctx }: { ctx: ChartCtx }): ReactElement {
  return (
    <>
      <CandidateCampaigns ctx={ctx} />
      <NeedsAttention ctx={ctx} />
      <QuestionsSummary ctx={ctx} />
    </>
  );
}

/** Open boards that link to nothing and have no suggestion. */
function looseBoards(ctx: ChartCtx): ChartBoard[] {
  const { data } = ctx;
  const inGroup = new Set(data.groups.flatMap((g) => g.board_ids));
  const suggested = new Set(data.suggestions.map((s) => s.investigation_id));
  return data.boards.filter((b) => b.status !== "closed" && !inGroup.has(b.id) && !suggested.has(b.id));
}

function NeedsAttention({ ctx }: { ctx: ChartCtx }): ReactElement {
  const { data } = ctx;
  const loose = looseBoards(ctx);
  const [allLoose, setAllLoose] = useState(false);
  const hidden = allLoose ? 0 : Math.max(0, loose.length - LOOSE_LISTED);
  return (
    <div className="lc-sec">
      <h3>Needs attention</h3>
      {data.suggestions.map((s) => (
        <SuggestionCard key={s.id} ctx={ctx} s={s} />
      ))}
      {loose.slice(0, loose.length - hidden).map((b) => (
        <LooseBoard key={b.id} b={b} onLook={() => ctx.select({ kind: "board", id: b.id })} />
      ))}
      {hidden > 0 && (
        <button type="button" className="lc-back" onClick={() => setAllLoose(true)}>
          Show {plural(hidden, "more board")} that link to nothing
        </button>
      )}
      {data.ioc_candidates.map((o) => (
        <IocCandidate key={o.id} ctx={ctx} o={o} />
      ))}
      {!data.suggestions.length && !loose.length && !data.ioc_candidates.length && (
        <div className="small muted">Nothing needs attention.</div>
      )}
    </div>
  );
}

function LooseBoard({ b, onLook }: { b: ChartBoard; onLook: () => void }): ReactElement {
  return (
    <div className="lc-item">
      <span className="mark orphan" />
      <div className="grow col" style={{ gap: 4 }}>
        <div>
          <b>#{b.number} isn't linked to anything.</b> <span className="muted">{b.title}</span>
        </div>
        <div className="row" style={{ gap: 6 }}>
          <Button size="sm" onClick={onLook}>
            Look at it
          </Button>
        </div>
      </div>
    </div>
  );
}

function IocCandidate({ ctx, o }: { ctx: ChartCtx; o: ChartCtx["data"]["ioc_candidates"][number] }): ReactElement {
  return (
    <div className="lc-item">
      <span className="mark ioc" />
      <div className="grow col" style={{ gap: 4 }}>
        <div>
          <b className="mono">{o.value}</b> is an IOC candidate <span className="muted">awaiting a decision</span>
        </div>
        <div className="row-wrap" style={{ gap: 6 }}>
          {o.board_ids.map((id) => (
            <Button key={id} size="sm" onClick={() => ctx.openBoard(id)}>
              Decide on #{ctx.boards.get(id)?.number}
            </Button>
          ))}
        </div>
      </div>
    </div>
  );
}

/** The team's open questions, counted; while they load a spinner, and if they failed, why, with Try again
 * (not "0 open questions"). */
function QuestionsSummary({ ctx }: { ctx: ChartCtx }): ReactElement {
  return (
    <div className="lc-sec">
      <h3>Questions</h3>
      <QueryView
        query={questionsQuery(ctx)}
        errorTitle="Could not load the questions"
        loadingLabel="Loading the questions…"
      >
        {(questions) => <OpenQuestionsCard ctx={ctx} open={questions.filter((q) => q.status === "open").length} />}
      </QueryView>
    </div>
  );
}

function OpenQuestionsCard({ ctx, open }: { ctx: ChartCtx; open: number }): ReactElement {
  const labels = useLabels();
  return (
    <button type="button" className="lc-card" onClick={() => ctx.showQuestions("")}>
      <span className="row">
        <b className="grow">{plural(open, "open question")}</b>
        <span className="muted small">
          for {labels.workspace.toLowerCase() || "the team"} and the {labels.intel_cell || "Intel cell"} →
        </span>
      </span>
    </button>
  );
}
