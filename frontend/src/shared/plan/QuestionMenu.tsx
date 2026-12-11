import type { ReactElement } from "react";
import { MoreHorizontal } from "lucide-react";
import { toast } from "../toast";
import type { PlanLevel, PlanQuestion } from "../types";
import { ActionMenu, type MenuAction } from "../ui/ActionMenu";
import { useSubmit } from "../ui/useSubmit";
import type { PlanRows } from "./planRows";
import { canMove, LEVELS, levelLabel, questionActs, type QuestionAct } from "./questions";
import { useInvestigationNoun } from "./useInvestigationNoun";

export interface QuestionMenuProps {
  q: PlanQuestion;
  plan: PlanRows;
  /** The id of the question's words. */
  textId: string;
}

/** Everything the reader may do with a question but decide what waits on it; nothing when there is nothing. */
export function QuestionMenu({ q, plan, textId }: QuestionMenuProps): ReactElement | null {
  const acts = questionActs(q, plan.reader);
  const noun = useInvestigationNoun();
  const level = useSubmit(async (to: PlanLevel) => {
    await plan.questionChanges.setLevel(q.id, to);
    toast(`Priority set to ${levelLabel(to).toLowerCase()}`);
  });
  const move = useSubmit(async (to: "top" | "bottom") => {
    await plan.questionChanges.move(q.id, to);
    toast(`Moved to the ${to} of ${levelLabel(q.level)}`);
  });
  if (acts.length === 0) return null;
  const offered = (act: QuestionAct, label: string, onPick: () => void): MenuAction[] =>
    acts.includes(act) ? [{ label, onPick }] : [];
  const ends = (["top", "bottom"] as const).filter((to) => canMove(plan.list.questions, q.id, to));
  const levels = LEVELS.map((to) => ({
    label: levelLabel(to),
    chosen: to === q.level,
    onPick: () => void (to !== q.level && level.submit(to)),
  }));
  return (
    <ActionMenu
      button={{
        icon: <MoreHorizontal size={15} />,
        label: "More actions",
        describedBy: textId,
        size: "sm",
        variant: "ghost",
      }}
      placement="fixed"
      groups={[
        {
          actions: [
            ...offered("start", `Start ${noun.a}`, () => plan.start(q)),
            ...offered("link", `Link ${noun.a}`, () => plan.open({ kind: "link", q })),
          ],
        },
        {
          actions: [
            ...offered("edit", editLabel(q, plan.reader.decides), () => plan.open({ kind: "question", q })),
            ...offered("answer", q.answer ? "Answer again" : "Write the answer", () =>
              plan.open({ kind: "answer", q }),
            ),
            ...offered("reopen", "Not actually answered…", () => plan.open({ kind: "reopen", q })),
            ...offered("owner", "Change the owner", () => plan.open({ kind: "owner", q })),
          ],
        },
        { label: "Priority", actions: acts.includes("level") ? levels : [] },
        { actions: ends.flatMap((to) => offered("move", `Move to the ${to}`, () => void move.submit(to))) },
        { actions: offered("remove", "Remove…", () => plan.open({ kind: "remove", q })) },
      ]}
    />
  );
}

function editLabel(q: PlanQuestion, decides: boolean): string {
  if (q.state === "suggested") return "Edit your suggestion";
  return decides ? "Edit the question" : "Suggest a change";
}
