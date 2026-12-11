// Which groups of a team's plan by priority are folded: the priorities, which start open, and the answered questions at
// the end of each, which start folded.
import { useState } from "react";
import type { PlanLevel } from "../types";

export interface LevelFolds {
  /** The priorities folded to their heading. */
  folded: ReadonlySet<PlanLevel>;
  toggle: (level: PlanLevel) => void;
  /** The priorities whose answered questions show. */
  answered: ReadonlySet<PlanLevel>;
  toggleAnswered: (level: PlanLevel) => void;
  /** Open a priority, and its answered questions too. */
  open: (level: PlanLevel, withAnswered: boolean) => void;
}

/** The set with one more, or one less. */
function flipped(set: ReadonlySet<PlanLevel>, level: PlanLevel): ReadonlySet<PlanLevel> {
  const next = new Set(set);
  if (!next.delete(level)) next.add(level);
  return next;
}

export function useLevelFolds(): LevelFolds {
  const [folded, setFolded] = useState<ReadonlySet<PlanLevel>>(new Set());
  const [answered, setAnswered] = useState<ReadonlySet<PlanLevel>>(new Set());
  return {
    folded,
    toggle: (level) => setFolded(flipped(folded, level)),
    answered,
    toggleAnswered: (level) => setAnswered(flipped(answered, level)),
    open: (level, withAnswered) => {
      setFolded(new Set([...folded].filter((l) => l !== level)));
      if (withAnswered) setAnswered(new Set([...answered, level]));
    },
  };
}
