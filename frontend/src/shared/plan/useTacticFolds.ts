// Which tactics on a team's plan are folded to their heading.
import { useState } from "react";

/** A plan with more hypotheses than this opens with every tactic folded, so that all of them are in view. */
const FOLD_ABOVE = 30;

export interface TacticFolds {
  folded: ReadonlySet<string>;
  toggle: (id: string) => void;
  /** There are tactics enough to fold together. */
  several: boolean;
  allFolded: boolean;
  /** Fold every tactic, or open them all once they are folded. */
  toggleAll: () => void;
}

/** The folds of the tactics shown (by id), of a plan that has `hypotheses` hypotheses as it opens. */
export function useTacticFolds(tactics: readonly string[], hypotheses: number): TacticFolds {
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set(hypotheses > FOLD_ABOVE ? tactics : []));
  const allFolded = tactics.every((id) => folded.has(id));
  return {
    folded,
    toggle: (id) => {
      const next = new Set(folded);
      if (!next.delete(id)) next.add(id);
      setFolded(next);
    },
    several: tactics.length > 1,
    allFolded,
    toggleAll: () => setFolded(new Set(allFolded ? [] : tactics)),
  };
}
