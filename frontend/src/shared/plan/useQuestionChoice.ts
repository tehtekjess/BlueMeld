// The question on a team's plan that an investigation being started serves, if any (SPEC 2.21).
import { useState } from "react";
import { queryFailed } from "../ui/QueryState";
import type { PlanKey } from "./data";
import { openQuestionChoices, type QuestionOption } from "./links";
import { usePlanList } from "./listData";

export interface QuestionChoice {
  /** The questions still to be answered; null until they have loaded. */
  options: readonly QuestionOption[] | null;
  /** They couldn't be loaded. */
  failed: boolean;
  /** The one chosen, by its id; empty for none. */
  chosen: string;
  choose: (id: string) => void;
}

/** Choosing one, starting from `first`, which is let go when it turns out to be no longer on the plan. */
export function useQuestionChoice(planKey: PlanKey, wsId: string, first: string): QuestionChoice {
  const list = usePlanList(planKey, wsId);
  const [picked, choose] = useState(first);
  const options = list.data ? openQuestionChoices(list.data, picked) : null;
  const gone = options !== null && !options.some((o) => o.id === picked);
  return { options, failed: queryFailed(list), chosen: gone ? "" : picked, choose };
}
