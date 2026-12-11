import type { ReactElement } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import type { BoardPlan, PlanList } from "../types";
import { FilterChecklist } from "../ui/FilterChecklist";
import { Loading } from "../ui/Loading";
import { queryFailed } from "../ui/QueryState";
import { questionChoices } from "./links";
import { UnlinkNote } from "./UnlinkNote";
import type { LinkPicks } from "./useLinkPicks";

export interface ServedQuestionsProps {
  /** What the plan lists, and the questions the investigation serves, as they load. */
  list: UseQueryResult<PlanList>;
  plan: UseQueryResult<BoardPlan>;
  picks: LinkPicks;
}

/** Which questions on the plan an investigation served, asked as it closes: the ones it is linked to are ticked. It can
 * be passed over, also when they can't be loaded; nothing is asked while the plan has no question. */
export function ServedQuestions({ list, plan, picks }: ServedQuestionsProps): ReactElement | null {
  if (queryFailed(list) || queryFailed(plan))
    return (
      <p className="plan-meta">
        The questions on the plan could not be loaded, so its links stay as they are. You can change them later, in its
        Summary.
      </p>
    );
  if (!list.data || !plan.data) return <Loading />;
  const choices = questionChoices(list.data);
  if (choices.length === 0) return null;
  return (
    <div className="checklist-form">
      <FilterChecklist
        legend="Which questions on the plan did it serve? (optional)"
        items={choices}
        chosen={picks.chosen}
        onChange={picks.choose}
        find="Find a question"
        none="The plan has no questions yet."
      />
      <p className="plan-meta">This links it to them, and answers none of them.</p>
      <UnlinkNote picks={picks} />
    </div>
  );
}
