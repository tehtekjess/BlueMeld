// The cards that the result of a query cites (SPEC 2.21), in its cell.
import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { plural } from "../format";
import type { PlanCard, TechQuestion, TechStep } from "../types";
import { Button } from "../ui/Button";
import { useTechBoards } from "./techBoards";
import { isLeft } from "./techState";
import { useTechWork } from "./techWork";

/** A tooltip names this many of the cards. */
const NAMED = 10;

/** What the cards say, a line each. */
function namesOf(cards: readonly PlanCard[]): string {
  const named = cards.slice(0, NAMED).map((card) => card.label);
  const more = cards.length - named.length;
  return [...named, ...(more > 0 ? [`and ${more} more`] : [])].join("\n");
}

export interface CitedCardsProps {
  k: TechStep;
  /** The technical question it is for. */
  t: TechQuestion;
  /** The id of the query's words. */
  whatId: string;
}

/** How many, a link to the investigation they are on, and for someone who works on it, the button that chooses which.
 * Nothing while no investigation works the technical question, or nothing has come of the query. */
export function CitedCards({ k, t, whatId }: CitedCardsProps): ReactElement | null {
  const { works } = useTechWork();
  const { boardPath, cite } = useTechBoards();
  const inv = t.investigation;
  const cites = k.cards.length > 0;
  const chooses = works && (cites || !isLeft(k.outcome));
  if (!inv || !(cites || chooses)) return null;
  return (
    <div className="plan-tech-cites">
      {cites && (
        <Link to={boardPath(inv.id)} title={namesOf(k.cards)}>
          {plural(k.cards.length, "card")} on #{inv.number}
        </Link>
      )}
      {chooses && (
        <Button
          size="sm"
          variant="ghost"
          aria-label={cites ? "Change the cited cards" : undefined}
          aria-describedby={whatId}
          onClick={() => cite(t, k)}
        >
          {cites ? "Change" : "Cite cards"}
        </Button>
      )}
    </div>
  );
}
