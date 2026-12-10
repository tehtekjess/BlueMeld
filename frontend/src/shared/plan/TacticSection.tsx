import { useId, type ReactElement } from "react";
import { Plus } from "lucide-react";
import { plural } from "../format";
import type { PlanQuestion } from "../types";
import { Button } from "../ui/Button";
import { GroupHead } from "./GroupHead";
import { addLabel, hypothesesCount, waitingWords, type TacticGroup } from "./hypotheses";
import { HypothesisRow } from "./HypothesisRow";
import type { PlanRows } from "./planRows";
import { answeredWords } from "./questions";

export interface TacticSectionProps {
  /** The tactic, with the hypotheses that show under it. */
  g: TacticGroup;
  /** The questions that show under each hypothesis, by its id. */
  under: ReadonlyMap<string, readonly PlanQuestion[]>;
  plan: PlanRows;
  folded: boolean;
  /** Fold it to its heading, or open it; none for the tactic shown alone, which stays open. */
  onFold?: () => void;
  /** Only what waits for approval shows. */
  onlyWaiting: boolean;
}

/** One tactic's hypotheses, each with its questions, under a heading that folds them away. */
export function TacticSection(props: TacticSectionProps): ReactElement {
  const { g, under, plan, folded, onlyWaiting } = props;
  const headingId = useId();
  return (
    <section className="plan-group" aria-labelledby={headingId}>
      <TacticHead id={headingId} {...props} />
      {!folded && g.hypotheses.length === 0 && <p className="plan-none plan-pad">{noneLine(g)}</p>}
      {!folded &&
        g.hypotheses.map((h) => (
          <HypothesisRow key={h.id} h={h} questions={under.get(h.id) ?? []} plan={plan} onlyWaiting={onlyWaiting} />
        ))}
    </section>
  );
}

type TacticHeadProps = Omit<TacticSectionProps, "under"> & { id: string };

/** Folded, what the tactic holds; open, what it covers and how many of its questions are answered, with a button that
 * adds a hypothesis. What waits shows either way. */
function TacticHead({ id, g, plan, folded, onFold, onlyWaiting }: TacticHeadProps): ReactElement {
  const counts = folded || g.gloss === undefined;
  return (
    <GroupHead id={id} name={g.name} folded={folded} onFold={onFold} summary={counts ? countsOf(g) : g.gloss}>
      {!counts && <span className="plan-meta">{answeredWords(g)}</span>}
      {g.waiting > 0 && <span className="badge badge-accent">{waitingWords(g)}</span>}
      {!folded && !onlyWaiting && (
        <AddUnder
          name={g.name}
          decides={plan.reader.decides}
          onAdd={() => plan.open({ kind: "hypothesis", tactic: g.id })}
        />
      )}
    </GroupHead>
  );
}

/** Add, or Suggest: short, as every tactic has one, with the tactic in its full name. */
function AddUnder({ name, decides, onAdd }: { name: string; decides: boolean; onAdd: () => void }): ReactElement {
  const label = `${addLabel(decides)} under ${name}`;
  return (
    <Button size="sm" variant="ghost" icon={<Plus size={14} />} aria-label={label} title={label} onClick={onAdd}>
      {decides ? "Add" : "Suggest"}
    </Button>
  );
}

/** "2 hypotheses · 1 of 4 questions answered · 1 TTP report". */
function countsOf(g: TacticGroup): string {
  const reports = g.ttpReports ? plural(g.ttpReports, "TTP report") : "";
  return [hypothesesCount(g.current), answeredWords(g), reports].filter(Boolean).join(" · ");
}

/** A tactic shown alone with nothing under it: what would go there, or that its TTP reports call for one. */
function noneLine(g: TacticGroup): string {
  if (!g.unexpected) return "No hypothesis yet. What do you think the actor did at this stage?";
  const filed = g.ttpReports === 1 ? "1 TTP report is filed" : `${g.ttpReports} TTP reports are filed`;
  return `No hypothesis yet, though ${filed} under ${g.name}.`;
}
