import type { ReactElement } from "react";
import type { PlanHypothesis, PlanInvestigation, PlanKnown, PlanList, PlanQuestion } from "../types";
import { AnswerQuestionDialog, type QuestionDialogProps } from "./AnswerQuestionDialog";
import { tacticGroups } from "./hypotheses";
import { HypothesisDialog } from "./HypothesisDialog";
import { LinkInvestigations } from "./LinkInvestigations";
import { LinkQuestions } from "./LinkQuestions";
import type { PlanSource } from "./listData";
import { NotExpectedDialog } from "./NotExpectedDialog";
import { OwnerDialog } from "./OwnerDialog";
import { QuestionDialog } from "./QuestionDialog";
import type { Under } from "./questions";
import { RemoveQuestion } from "./RemoveQuestion";
import { ReopenQuestionDialog } from "./ReopenQuestionDialog";

/** What is done with a question in a dialog of its own. */
const WITH_QUESTION = {
  answer: AnswerQuestionDialog,
  link: LinkInvestigations,
  reopen: ReopenQuestionDialog,
  owner: OwnerDialog,
  remove: RemoveQuestion,
} as const satisfies Readonly<Record<string, (props: QuestionDialogProps) => ReactElement>>;

interface OnQuestion {
  kind: keyof typeof WITH_QUESTION;
  q: PlanQuestion;
}

/** A dialog over the plan: a hypothesis, new (under a tactic, or one still to choose, and supporting a requirement, or
 * none yet) or changed; a question, new
 * (under something, or still to choose, and from an assumption it tests, or from nothing) or changed; something done
 * with a question; the questions that an investigation which serves none could serve; or why a tactic is not
 * expected. */
export type PlanDialog =
  | { kind: "hypothesis"; tactic?: string; h?: PlanHypothesis; requirement?: string }
  | { kind: "question"; under?: Under; q?: PlanQuestion; tests?: PlanKnown }
  | { kind: "not-expected"; tactic: string }
  | { kind: "serves"; inv: PlanInvestigation }
  | OnQuestion;

function isOnQuestion(d: PlanDialog): d is OnQuestion {
  return d.kind in WITH_QUESTION;
}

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
  if (isOnQuestion(dialog)) {
    const Done = WITH_QUESTION[dialog.kind];
    return <Done q={now(dialog.q)} {...shared} />;
  }
  switch (dialog.kind) {
    case "hypothesis":
      return (
        <HypothesisDialog
          list={list}
          tactic={dialog.tactic}
          requirement={dialog.requirement}
          editing={dialog.h}
          {...shared}
        />
      );
    case "question":
      return <QuestionDialog list={list} under={dialog.under} editing={dialog.q} tests={dialog.tests} {...shared} />;
    case "not-expected": {
      const g = tacticGroups(list).find((x) => x.id === dialog.tactic);
      return g ? <NotExpectedDialog g={g} {...shared} /> : null;
    }
    case "serves":
      return <LinkQuestions inv={dialog.inv} linked={[]} {...shared} />;
  }
}
