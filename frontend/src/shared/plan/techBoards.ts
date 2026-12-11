// The investigations that the technical questions of an investigation plan are worked in (SPEC 2.21), for the parts of
// its grid.
import { createContext, useContext } from "react";
import type { PlanQuestionInvestigation, TechQuestion, TechStep } from "../types";

/** What a part of the grid needs to say where a technical question is worked, and what its results cite. */
export interface TechBoards {
  /** The ones linked to the question, those still being worked first. */
  investigations: readonly PlanQuestionInvestigation[];
  /** An investigation's page, in the area that shows the plan. */
  boardPath: (id: string) => string;
  /** Say which works a technical question; with null, that none does. */
  workIn: (t: TechQuestion, inv: PlanQuestionInvestigation | null) => void;
  /** Start one from a technical question; none in an area, or for a reader, that doesn't. */
  start: ((t: TechQuestion) => void) | undefined;
  /** Link others to the question. */
  link: () => void;
  /** Choose the cards that the result of a query cites. */
  cite: (t: TechQuestion, k: TechStep) => void;
}

const TechBoardsContext = createContext<TechBoards | null>(null);
export const TechBoardsProvider = TechBoardsContext.Provider;

/** The investigations of the grid that a part of it is in. */
export function useTechBoards(): TechBoards {
  const boards = useContext(TechBoardsContext);
  if (!boards) throw new Error("A part of an investigation plan is drawn outside its grid.");
  return boards;
}
