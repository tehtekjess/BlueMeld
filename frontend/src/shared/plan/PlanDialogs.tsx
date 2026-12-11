import type { ReactElement } from "react";
import type { PlanHypothesis, PlanKnown, PlanList, PlanQuestion } from "../types";
import { AnswerQuestionDialog } from "./AnswerQuestionDialog";
import { tacticGroups } from "./hypotheses";
import { HypothesisDialog } from "./HypothesisDialog";
import type { PlanSource } from "./listData";
import { NotExpectedDialog } from "./NotExpectedDialog";
import { OwnerDialog } from "./OwnerDialog";
import { QuestionDialog } from "./QuestionDialog";
import type { Under } from "./questions";
import { RemoveQuestion } from "./RemoveQuestion";
import { ReopenQuestionDialog } from "./ReopenQuestionDialog";

/** A dialog over the plan: a hypothesis, new (under a tactic, or one still to choose) or changed; a question, new
 * (under something, or still to choose, and from an assumption it tests, or from nothing) or changed; something done
 * with a question; or why a tactic is not expected. */
export type PlanDialog =
  | { kind: "hypothesis"; tactic?: string; h?: PlanHypothesis }
  | { kind: "question"; under?: Under; q?: PlanQuestion; tests?: PlanKnown }
  | { kind: "not-expected"; tactic: string }
  | { kind: "answer" | "reopen" | "owner" | "remove"; q: PlanQuestion };

export interface PlanDialogsProps {
  dialog: PlanDialog;
  source: PlanSource;
  list: PlanList;
  onClose: () => void;
}

/** The dialog that is open. What it is about follows the plan as it changes, or stays as it last was once it has left
 * the plan. */
export function PlanDialogs({ dialog, source, list, onClose }: PlanDialogsProps): ReactElement | null {
  const shared = { source, onClose };
  const now = (q: PlanQuestion): PlanQuestion => list.questions.find((x) => x.id === q.id) ?? q;
  switch (dialog.kind) {
    case "hypothesis":
      return <HypothesisDialog list={list} tactic={dialog.tactic} editing={dialog.h} {...shared} />;
    case "question":
      return <QuestionDialog list={list} under={dialog.under} editing={dialog.q} tests={dialog.tests} {...shared} />;
    case "not-expected": {
      const g = tacticGroups(list).find((x) => x.id === dialog.tactic);
      return g ? <NotExpectedDialog g={g} {...shared} /> : null;
    }
    case "answer":
      return <AnswerQuestionDialog q={now(dialog.q)} {...shared} />;
    case "reopen":
      return <ReopenQuestionDialog q={now(dialog.q)} {...shared} />;
    case "owner":
      return <OwnerDialog q={now(dialog.q)} {...shared} />;
    case "remove":
      return <RemoveQuestion q={now(dialog.q)} {...shared} />;
  }
}
