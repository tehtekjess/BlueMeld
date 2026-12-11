// A tactic with no hypothesis on a team's plan (SPEC 2.21): that the team expects none, with why and who said so, or
// that there is none yet. Someone who decides says which of the two it is.
import type { ReactElement, ReactNode } from "react";
import { toast } from "../toast";
import type { PlanNotExpected } from "../types";
import { Button } from "../ui/Button";
import { useSubmit } from "../ui/useSubmit";
import { byWhen } from "./bits";
import type { TacticGroup } from "./hypotheses";
import type { PlanRows } from "./planRows";

interface NoneProps {
  g: TacticGroup;
  plan: PlanRows;
}

/** A tactic the team expects to find nothing under: why, and who said so. */
export function NotExpected({ g, why, plan }: NoneProps & { why: PlanNotExpected }): ReactElement {
  const expect = useSubmit(async () => {
    await plan.tacticChanges.expected(g.id);
    toast(`${g.name} is expected again`);
  });
  return (
    <NoneLine
      g={g}
      text={
        <>
          <strong>Not expected:</strong> {why.reason} <span className="plan-meta">{byWhen(why.by, why.at)}</span>
        </>
      }
    >
      {plan.reader.decides && (
        <>
          <Button size="sm" onClick={() => plan.open({ kind: "not-expected", tactic: g.id })}>
            Change the reason
          </Button>
          <Button size="sm" variant="ghost" busy={expect.busy} onClick={() => void expect.submit()}>
            Mark as expected
          </Button>
        </>
      )}
    </NoneLine>
  );
}

/** A tactic that has no hypothesis yet: what would go there. */
export function NoHypothesis({ g, plan }: NoneProps): ReactElement {
  return (
    <NoneLine g={g} text={noneYet(g)}>
      {plan.reader.decides && (
        <Button size="sm" onClick={() => plan.open({ kind: "not-expected", tactic: g.id })}>
          Mark as not expected
        </Button>
      )}
    </NoneLine>
  );
}

/** What would go there, or that its TTP reports, or what is suggested, call for a hypothesis. */
function noneYet(g: TacticGroup): string {
  if (g.hypotheses.length > 0) return "No hypothesis on the plan yet, only suggested.";
  if (!g.unexpected) return "No hypothesis yet. What do you think the actor did at this stage?";
  const filed = g.ttpReports === 1 ? "1 TTP report is filed" : `${g.ttpReports} TTP reports are filed`;
  return `No hypothesis yet, though ${filed} under ${g.name}.`;
}

/** A line about the tactic, and what can be done about it. Its words take the focus when the button that had it goes. */
function NoneLine({ g, text, children }: { g: TacticGroup; text: ReactNode; children: ReactNode }): ReactElement {
  return (
    <div className="plan-none-under" data-keeps-focus={`none-under-${g.id}`}>
      <p className="plan-none" tabIndex={-1}>
        {text}
      </p>
      {children && <div className="plan-row-actions">{children}</div>}
    </div>
  );
}
