import { useId, type ReactElement } from "react";
import { Plus } from "lucide-react";
import { plural } from "../format";
import type { PlanQuestion } from "../types";
import { Button } from "../ui/Button";
import { GroupHead } from "./GroupHead";
import { addLabel, hypothesesCount, waitingCounts, waitingWords, type TacticGroup } from "./hypotheses";
import { HypothesisRow } from "./HypothesisRow";
import { NoHypothesis, NotExpected } from "./NotExpected";
import type { PlanRows } from "./planRows";
import { answeredWords, countsOf } from "./questions";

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
  /** It is the tactic the list is narrowed to. */
  chosen: boolean;
  /** Only some of what is under it shows. */
  some: boolean;
}

/** One tactic's hypotheses, each with its questions, under a heading that folds them away. */
export function TacticSection(props: TacticSectionProps): ReactElement {
  const { g, under, plan, folded, onlyWaiting } = props;
  const headingId = useId();
  return (
    <section className="plan-group" aria-labelledby={headingId}>
      <TacticHead id={headingId} {...props} />
      {!folded && <NoneUnder {...props} />}
      {!folded &&
        g.hypotheses.map((h) => (
          <HypothesisRow key={h.id} h={h} questions={under.get(h.id) ?? []} plan={plan} onlyWaiting={onlyWaiting} />
        ))}
    </section>
  );
}

/** Folded, what the tactic holds; open, what it covers and how many of its questions are answered, or, when only some
 * of it shows, how many questions do, with a button that adds a hypothesis. What waits shows either way. */
function TacticHead(props: TacticSectionProps & { id: string }): ReactElement {
  const { id, g, plan, folded, onFold, onlyWaiting } = props;
  const inFull = folded || g.gloss === undefined;
  const { questions, waiting } = shownIn(props);
  return (
    <GroupHead id={id} name={g.name} folded={folded} onFold={onFold} summary={inFull ? holdsOf(g) : g.gloss}>
      {!inFull && <span className="plan-meta">{questions}</span>}
      {waiting && <span className="badge badge-accent">{waiting}</span>}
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

/** How many questions a tactic has, and what waits under it: of all of it, or of what shows. */
function shownIn({ g, under, some }: TacticSectionProps): { questions: string; waiting: string } {
  if (!some) return { questions: answeredWords(g), waiting: waitingWords(g) };
  const questions = g.hypotheses.flatMap((h) => under.get(h.id) ?? []);
  return {
    questions: countsOf(questions, true),
    waiting: waitingWords(waitingCounts([...g.hypotheses, ...questions])),
  };
}

/** "2 hypotheses · 1 of 4 questions answered · 1 TTP report". */
function holdsOf(g: TacticGroup): string {
  const reports = g.ttpReports ? plural(g.ttpReports, "TTP report") : "";
  return [hypothesesCount(g.current), answeredWords(g), reports].filter(Boolean).join(" · ");
}

/** Of a tactic with no hypothesis on the plan: that none is expected, or, for the tactic that is chosen, that there is
 * none yet. */
function NoneUnder({ g, plan, chosen }: TacticSectionProps): ReactElement | null {
  if (g.current > 0) return null;
  if (g.notExpected) return <NotExpected g={g} why={g.notExpected} plan={plan} />;
  return chosen ? <NoHypothesis g={g} plan={plan} /> : null;
}
