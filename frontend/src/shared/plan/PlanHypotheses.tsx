// What a team thinks the actor did, under the top of its plan (SPEC 2.21): every ATT&CK tactic as a cell, then the
// hypotheses by tactic in the matrix's order.
import { useRef, useState, type ReactElement, type Ref } from "react";
import { ListTree, Plus, X } from "lucide-react";
import { usePlanRequirements } from "../requirements/data";
import type { PlanHypothesis, PlanList, PlanRequirement } from "../types";
import { Button } from "../ui/Button";
import { Empty } from "../ui/Empty";
import { Loading } from "../ui/Loading";
import { QueryView } from "../ui/QueryView";
import { addLabel, hypothesesCount, tacticGroups, type TacticGroup } from "./hypotheses";
import { HypothesisDialog } from "./HypothesisDialog";
import type { HypothesisList } from "./HypothesisRow";
import { useHypothesisChanges, usePlanList, type PlanSource } from "./listData";
import { TacticSection } from "./TacticSection";
import { TacticStrip } from "./TacticStrip";
import { useTacticFolds, type TacticFolds } from "./useTacticFolds";
import "./plan-list.css";

interface PlanHypothesesProps {
  source: PlanSource;
  /** How often to read the plan again, in an area no live message reaches when a team files a TTP report. */
  pollMs?: number;
}

/** The plan's tactics and hypotheses, once both they and the requirements they name have loaded. */
export function PlanHypotheses({ source, pollMs }: PlanHypothesesProps): ReactElement {
  const list = usePlanList(source.planKey, source.team.id, pollMs);
  const requirements = usePlanRequirements(source.listKey, source.team.id);
  if (requirements.isPending && !list.isError) return <Loading />;
  return (
    <QueryView query={list} errorTitle="Could not load the hypotheses">
      {(l) => <Hypotheses list={l} requirements={requirements.data?.requirements ?? []} source={source} />}
    </QueryView>
  );
}

/** The dialog open over the list, if one is: a new hypothesis (under a tactic, or one still to choose), or a change
 * to one. */
interface Editing {
  tactic?: string;
  h?: PlanHypothesis;
}

interface HypothesesProps {
  list: PlanList;
  requirements: readonly PlanRequirement[];
  source: PlanSource;
}

function Hypotheses({ list, requirements, source }: HypothesesProps): ReactElement {
  const groups = tacticGroups(list);
  const planned = groups.filter((g) => g.hypotheses.length > 0);
  const [chosen, setChosen] = useState<string>();
  const [editing, setEditing] = useState<Editing | null>(null);
  const folds = useTacticFolds(
    planned.map((g) => g.id),
    list.hypotheses.length,
  );
  const title = useRef<HTMLHeadingElement | null>(null);
  const only = groups.find((g) => g.id === chosen);
  const showAll = (): void => {
    setChosen(undefined);
    title.current?.focus(); // the button pressed goes away
  };
  const plan: HypothesisList = {
    decides: list.decides,
    groups,
    requirements,
    changes: useHypothesisChanges(source.planKey, source.team.id),
    onEdit: (h) => setEditing({ h }),
  };
  return (
    <>
      <TacticStrip groups={groups} chosen={only?.id} onChoose={setChosen} />
      <section className="plan-hypotheses" aria-labelledby="plan-hypotheses-title">
        <ListHead groups={groups} only={only} folds={folds} onShowAll={showAll} titleRef={title} />
        <div className="panel plan-list">
          {only || planned.length > 0 ? (
            (only ? [only] : planned).map((g) => (
              <TacticSection
                key={g.id}
                g={g}
                plan={plan}
                folded={!only && folds.folded.has(g.id)}
                onFold={only ? undefined : () => folds.toggle(g.id)}
                onAdd={() => setEditing({ tactic: g.id })}
              />
            ))
          ) : (
            <NoHypotheses decides={list.decides} onAdd={() => setEditing({})} />
          )}
        </div>
      </section>
      {editing && (
        <HypothesisDialog
          source={source}
          list={list}
          tactic={editing.tactic}
          editing={editing.h}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

interface ListHeadProps {
  groups: readonly TacticGroup[];
  /** The tactic shown alone, if one is. */
  only: TacticGroup | undefined;
  folds: TacticFolds;
  onShowAll: () => void;
  titleRef: Ref<HTMLHeadingElement>;
}

/** The list's heading, how many hypotheses there are and how many wait, the tactic shown alone (a button that shows
 * them all again), and a button that folds or opens every tactic. */
function ListHead({ groups, only, folds, onShowAll, titleRef }: ListHeadProps): ReactElement {
  return (
    <div className="plan-section-head plan-list-head">
      <h2 id="plan-hypotheses-title" ref={titleRef} tabIndex={-1}>
        Hypotheses
      </h2>
      <span className="plan-meta">{summaryOf(groups)}</span>
      <span className="spacer" />
      {only && (
        <Button size="sm" aria-label={`Only ${only.name}: show every tactic`} onClick={onShowAll}>
          Only {only.name}
          <X size={13} aria-hidden />
        </Button>
      )}
      {!only && folds.several && (
        <Button size="sm" variant="ghost" onClick={folds.toggleAll}>
          {folds.allFolded ? "Open every tactic" : "Fold every tactic"}
        </Button>
      )}
    </div>
  );
}

/** "12 hypotheses · 2 waiting for approval"; nothing while there are none. */
function summaryOf(groups: readonly TacticGroup[]): string {
  const sum = (of: (g: TacticGroup) => number): number => groups.reduce((n, g) => n + of(g), 0);
  const current = sum((g) => g.current);
  const waiting = sum((g) => g.waiting);
  const said = [current && hypothesesCount(current), waiting && `${waiting} waiting for approval`];
  return said.filter(Boolean).join(" · ");
}

function NoHypotheses({ decides, onAdd }: { decides: boolean; onAdd: () => void }): ReactElement {
  return (
    <Empty
      icon={<ListTree size={28} />}
      title="No hypotheses yet"
      term="hypothesis"
      action={
        <Button size="sm" icon={<Plus size={14} />} onClick={onAdd}>
          {addLabel(decides)}
        </Button>
      }
    >
      Write down what you think the actor did at each stage, under its tactic, and why you think so.
    </Empty>
  );
}
