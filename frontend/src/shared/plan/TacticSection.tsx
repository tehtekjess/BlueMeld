import { useId, type ReactElement } from "react";
import { ChevronDown, ChevronRight, Plus } from "lucide-react";
import { plural } from "../format";
import { Button } from "../ui/Button";
import { addLabel, hypothesesCount, waitingWords, type TacticGroup } from "./hypotheses";
import { HypothesisRow, type HypothesisList } from "./HypothesisRow";

interface TacticSectionProps {
  g: TacticGroup;
  plan: HypothesisList;
  folded: boolean;
  /** Fold it to its heading, or open it; none for the tactic shown alone, which stays open. */
  onFold?: () => void;
  /** Add a hypothesis under this tactic, or suggest one; none while only what waits is shown. */
  onAdd?: () => void;
}

/** One tactic's hypotheses under a heading that folds them away. */
export function TacticSection({ g, plan, folded, onFold, onAdd }: TacticSectionProps): ReactElement {
  const headingId = useId();
  return (
    <section className="plan-group" aria-labelledby={headingId}>
      <div className="plan-group-head">
        <h3 id={headingId} className="plan-group-title">
          {onFold ? <FoldButton name={g.name} folded={folded} onFold={onFold} /> : g.name}
        </h3>
        <span className="plan-meta plan-group-summary">{folded ? countsOf(g) : (g.gloss ?? countsOf(g))}</span>
        {g.waiting > 0 && <span className="badge badge-accent">{waitingWords(g)}</span>}
        {!folded && onAdd && <AddUnder name={g.name} decides={plan.decides} onAdd={onAdd} />}
      </div>
      {!folded && <Rows g={g} plan={plan} />}
    </section>
  );
}

function FoldButton({ name, folded, onFold }: { name: string; folded: boolean; onFold: () => void }): ReactElement {
  return (
    <button type="button" className="plan-fold" aria-expanded={!folded} onClick={onFold}>
      {folded ? <ChevronRight size={16} aria-hidden /> : <ChevronDown size={16} aria-hidden />}
      {name}
    </button>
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

function Rows({ g, plan }: { g: TacticGroup; plan: HypothesisList }): ReactElement {
  if (g.hypotheses.length === 0) return <p className="plan-none plan-pad">{noneLine(g)}</p>;
  return (
    <>
      {g.hypotheses.map((h) => (
        <HypothesisRow key={h.id} h={h} plan={plan} />
      ))}
    </>
  );
}

/** "2 hypotheses · 1 TTP report". */
function countsOf(g: TacticGroup): string {
  const counts = [hypothesesCount(g.current)];
  if (g.ttpReports) counts.push(plural(g.ttpReports, "TTP report"));
  return counts.join(" · ");
}

/** A tactic shown alone with nothing under it: what would go there, or that its TTP reports call for one. */
function noneLine(g: TacticGroup): string {
  if (!g.unexpected) return "No hypothesis yet. What do you think the actor did at this stage?";
  const filed = g.ttpReports === 1 ? "1 TTP report is filed" : `${g.ttpReports} TTP reports are filed`;
  return `No hypothesis yet, though ${filed} under ${g.name}.`;
}
