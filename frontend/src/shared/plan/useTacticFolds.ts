// Which groups of a team's plan are folded to their heading: its tactics, and the questions asked under a requirement.
import { useState } from "react";

/** The group of the questions asked straight under a requirement: no tactic's name, so it folds beside them. */
export const UNDER_REQUIREMENTS = "under-requirements";

export interface TacticFolds {
  folded: ReadonlySet<string>;
  toggle: (id: string) => void;
  /** There are groups enough to fold together. */
  several: boolean;
  allFolded: boolean;
  /** Fold every group, or open them all once they are folded. */
  toggleAll: () => void;
  /** Open a group, if it is folded. */
  open: (id: string) => void;
}

/** The folds of the groups shown, by id. A long plan opens with every one folded, so that all of them are in view. */
export function useTacticFolds(groups: readonly string[], long: boolean): TacticFolds {
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set(long ? groups : []));
  const allFolded = groups.every((id) => folded.has(id));
  return {
    folded,
    toggle: (id) => {
      const next = new Set(folded);
      if (!next.delete(id)) next.add(id);
      setFolded(next);
    },
    several: groups.length > 1,
    allFolded,
    toggleAll: () => setFolded(new Set(allFolded ? [] : groups)),
    open: (id) => setFolded(new Set([...folded].filter((x) => x !== id))),
  };
}
