// Saying where the technical questions of an investigation plan are worked, and which cards their results cite (SPEC
// 2.21): the dialogs, and what the grid's parts open them with.
import { useState, type ReactElement, type ReactNode } from "react";
import { plural } from "../format";
import { toast } from "../toast";
import type { InvestigationPlan, PlanQuestionInvestigation, TechQuestion, TechStep } from "../types";
import { Confirm } from "../ui/Confirm";
import { useSubmit } from "../ui/useSubmit";
import { CiteCards } from "./CiteCards";
import { workedFirst } from "./links";
import type { PlanSource } from "./listData";
import { TechBoardsProvider } from "./techBoards";
import type { TechChanges } from "./techData";
import { stepsOf } from "./techState";

export interface WorkedInDialogsProps {
  plan: InvestigationPlan;
  source: PlanSource;
  changes: TechChanges;
  /** Link investigations to the question. */
  onLink: () => void;
  /** The grid, whose parts open them. */
  children: ReactNode;
}

/** A technical question and the investigation it is to go to; null for none. */
interface Move {
  t: TechQuestion;
  to: PlanQuestionInvestigation | null;
}

/** A query and the investigation whose cards its result is to cite, as they were when the dialog opened. */
interface Citing {
  t: TechQuestion;
  k: TechStep;
  inv: PlanQuestionInvestigation;
}

/** How many cards the results on a technical question cite. */
function citedCount(t: TechQuestion): number {
  return new Set(stepsOf(t).flatMap((k) => k.cards.map((card) => card.id))).size;
}

/** The grid, with the investigations of the question for its parts. A technical question whose results cite cards asks
 * before it leaves the investigation they are on, since they are then cited no more. */
export function WorkedInDialogs({ plan, source, changes, onLink, children }: WorkedInDialogsProps): ReactElement {
  const [leaving, setLeaving] = useState<Move | null>(null);
  const [citing, setCiting] = useState<Citing | null>(null);
  const { question: q, hypothesis } = plan;
  const { onStart } = source;
  const send = async ({ t, to }: Move): Promise<void> => {
    await changes.workIn(t.id, to?.id ?? null);
    toast(to ? `Worked in #${to.number}` : "Worked in none now");
  };
  const move = useSubmit(send);
  return (
    <TechBoardsProvider
      value={{
        investigations: workedFirst(q.investigations),
        boardPath: source.boardPath,
        workIn: (t, to) => (citedCount(t) > 0 ? setLeaving({ t, to }) : void move.submit({ t, to })),
        start: onStart && ((t) => onStart({ q, hypothesis: hypothesis?.text, row: t })),
        link: onLink,
        cite: (t, k) => t.investigation && setCiting({ t, k, inv: t.investigation }),
      }}
    >
      {children}
      {leaving && <Leaving move={leaving} onMove={() => send(leaving)} onClose={() => setLeaving(null)} />}
      {citing && (
        <CiteCards {...citing} rows={plan.rows} source={source} changes={changes} onClose={() => setCiting(null)} />
      )}
    </TechBoardsProvider>
  );
}

interface LeavingProps {
  move: Move;
  onMove: () => Promise<void>;
  onClose: () => void;
}

/** Asks before a technical question's results stop citing the cards they do. */
function Leaving({ move: { t, to }, onMove, onClose }: LeavingProps): ReactElement {
  const from = `#${t.investigation?.number}`;
  const cards = plural(citedCount(t), "card");
  return (
    <Confirm
      title={`Take this technical question out of ${from}?`}
      body={`Its results cite ${cards} on ${from}. The cards stay there, and its results no longer cite them.`}
      confirmLabel={to ? `Work it in #${to.number}` : "Take it out"}
      onConfirm={onMove}
      onClose={onClose}
    />
  );
}
