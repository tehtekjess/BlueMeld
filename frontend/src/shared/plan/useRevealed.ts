// A link to a question on a team's plan (SPEC 2.21) ends in the question's id. Following it opens what the question is
// folded in, and gives its words the focus, in view.
import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import type { PlanList, PlanQuestion } from "../types";
import { isOpen } from "./questions";
import { focusRow } from "./useFocusKept";
import type { ListView } from "./useListView";
import { UNDER_REQUIREMENTS } from "./useTacticFolds";

/** The id of the row a link leads to; none for an address that leads to no row. */
export function linkedRow(hash: string): string | null {
  return hash.slice(1) || null;
}

/** Open the group a question is in, however the list is arranged. */
function openGroupOf(q: PlanQuestion, list: PlanList, { view, folds, levels }: ListView): void {
  if (view === "priority") levels.open(q.level, !isOpen(q));
  else folds.open(list.hypotheses.find((h) => h.id === q.hypothesis_id)?.tactic ?? UNDER_REQUIREMENTS);
}

/** Lead the reader to the question in the address, each time a link to one is followed. */
export function useRevealed(list: PlanList, at: ListView): void {
  const { hash, key } = useLocation();
  const id = linkedRow(hash);
  // the last link followed: what its question is folded in is open
  const [followed, setFollowed] = useState<string | null>(null);
  const reveal = useRef<() => void>(() => undefined);
  reveal.current = () => {
    const q = list.questions.find((x) => x.id === id);
    if (q) openGroupOf(q, list, at);
  };
  useEffect(() => {
    if (id === null) return;
    reveal.current();
    setFollowed(key);
  }, [id, key]);
  useEffect(() => {
    if (id !== null && followed === key) focusRow(id);
  }, [id, key, followed]);
}
