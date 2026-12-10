import type { ReactElement, ReactNode } from "react";
import type { PlanHypothesis, PlanHypothesisChange } from "../types";
import { MarkedText } from "./bits";
import { changeShown, tacticNameIn, type ChangeShown, type TacticGroup } from "./hypotheses";

export interface SuggestedChangeProps {
  h: PlanHypothesis;
  change: PlanHypothesisChange;
  groups: readonly TacticGroup[];
  /** Each requirement's place on the list, by id; null when they couldn't be loaded. */
  places: ReadonlyMap<string, number> | null;
}

/** What a suggested change would set, against what the hypothesis says now: what it adds underlined, what it takes
 * away struck through. A field it leaves as it is isn't shown. */
export function SuggestedChange({ h, change, groups, places }: SuggestedChangeProps): ReactElement {
  const c = changeShown(h, change, places);
  if (c.nothing) return <p className="plan-none">The hypothesis says this already.</p>;
  return (
    <dl className="plan-change">
      {c.text !== null && (
        <Line name="Hypothesis">
          <MarkedText before={h.text} after={c.text} />
        </Line>
      )}
      {c.tactic !== null && (
        <Line name="Tactic">
          <del>{tacticNameIn(groups, h.tactic)}</del> <ins>{tacticNameIn(groups, c.tactic)}</ins>
        </Line>
      )}
      {c.why !== null && (
        <Line name="Why">
          <MarkedText before={h.why} after={c.why} />
        </Line>
      )}
      {c.unnamed && <Line name="Requirements">It changes these, but they could not be loaded.</Line>}
      {(c.added.length > 0 || c.removed.length > 0) && (
        <Line name="Requirements">
          <RequirementChanges c={c} />
        </Line>
      )}
    </dl>
  );
}

/** A field a change sets, and what it does to it. */
export function Line({ name, children }: { name: string; children: ReactNode }): ReactElement {
  return (
    <>
      <dt>{name}</dt>
      <dd>{children}</dd>
    </>
  );
}

function RequirementChanges({ c }: { c: ChangeShown }): ReactElement {
  return (
    <span className="plan-chips">
      {c.added.map((n) => (
        <ins key={n}>Requirement {n}</ins>
      ))}
      {c.removed.map((n) => (
        <del key={n}>Requirement {n}</del>
      ))}
    </span>
  );
}
