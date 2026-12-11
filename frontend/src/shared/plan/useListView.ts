// How a team's plan is listed (SPEC 2.21): how it is arranged and narrowed, which the address holds, and which of its
// groups are folded.
import { useEffect, useRef, type RefObject } from "react";
import { usePlanAddress } from "./planAddress";
import { inForce, NO_FILTER, refined, type PlanFilter } from "./planFilter";
import type { PlanRows } from "./planRows";
import { isLong, shownOf, type PlanView, type Shown } from "./planShown";
import { useLevelFolds, type LevelFolds } from "./useLevelFolds";
import { UNDER_REQUIREMENTS, useTacticFolds, type TacticFolds } from "./useTacticFolds";

export interface ListView {
  view: PlanView;
  setView: (view: PlanView) => void;
  shown: Shown;
  /** What it is narrowed to: what the address asks for, as far as the plan has it. */
  filter: PlanFilter;
  /** Narrow it to this too. */
  narrow: (to: Partial<PlanFilter>) => void;
  /** Show only what waits for approval: by tactic, as hypotheses wait too. */
  showWaiting: () => void;
  showAll: () => void;
  folds: TacticFolds;
  levels: LevelFolds;
  /** The list's heading, which takes the focus when the button pressed goes away. */
  title: RefObject<HTMLHeadingElement | null>;
}

/** The groups the list has when all of it shows, by id: each tactic with a hypothesis, then the questions asked under
 * a requirement. */
function groupIds(all: Shown): string[] {
  return [...all.groups.map((g) => g.id), ...(all.loose.length ? [UNDER_REQUIREMENTS] : [])];
}

export function useListView({ list, groups, requirements, reader, owns }: PlanRows): ListView {
  const { view, filter: asked, go } = usePlanAddress();
  const filter = inForce(asked, { list, tactics: groups.map((g) => g.id), requirements, owns });
  const all = shownOf(list, groups, { filter: NO_FILTER, readerId: reader.id });
  const folds = useTacticFolds(groupIds(all), isLong(list));
  const levels = useLevelFolds();
  const title = useRef<HTMLHeadingElement | null>(null);
  // the last thing waiting was decided: what is suggested later doesn't narrow the list again by itself
  const decided = asked.waiting && !filter.waiting;
  useEffect(() => {
    if (decided) go({ filter: NO_FILTER }, { correct: true });
  }, [decided, go]);
  return {
    view,
    setView: (to) => go({ view: to }),
    shown: shownOf(list, groups, { filter, readerId: reader.id }),
    filter,
    narrow: (to) => go({ filter: refined(filter, to) }),
    showWaiting: () => {
      go({ view: "tactic", filter: refined(filter, { waiting: true }) });
      title.current?.focus();
    },
    showAll: () => {
      go({ filter: NO_FILTER });
      title.current?.focus();
    },
    folds,
    levels,
    title,
  };
}
