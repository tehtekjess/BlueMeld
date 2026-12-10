// What a team thinks the actor did, under the top of its plan (SPEC 2.21): every ATT&CK tactic as a cell, then the
// hypotheses by tactic in the matrix's order.
import { useRef, useState, type ReactElement, type RefObject } from "react";
import { ListTree, Plus, X } from "lucide-react";
import { usePlanRequirements } from "../requirements/data";
import type { PlanHypothesis, PlanList, PlanRequirement } from "../types";
import { Button } from "../ui/Button";
import { Empty } from "../ui/Empty";
import { Loading } from "../ui/Loading";
import { QueryView } from "../ui/QueryView";
import { addLabel, hypothesesCount, tacticGroups, waits, type TacticGroup } from "./hypotheses";
import { HypothesisDialog } from "./HypothesisDialog";
import type { HypothesisList } from "./HypothesisRow";
import { useHypothesisChanges, usePlanList, type PlanSource } from "./listData";
import { TacticSection } from "./TacticSection";
import { TacticStrip } from "./TacticStrip";
import { useFocusKept } from "./useFocusKept";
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
      {(l) => <Hypotheses list={l} requirements={requirements.data?.requirements ?? null} source={source} />}
    </QueryView>
  );
}

/** The dialog open over the list, if one is: a new hypothesis (under a tactic, or one still to choose), or a change
 * to one. */
interface Editing {
  tactic?: string;
  h?: PlanHypothesis;
}

/** What the list is narrowed to, if anything: one tactic, by its shortname, or what waits for approval. */
type Narrowed = { tactic: string } | "waiting" | null;

/** The groups shown, and what to call the narrowing. A narrowing that has nothing left to show is over: the last thing
 * waiting was decided, or the tactic has left the list. */
interface Shown {
  groups: readonly TacticGroup[];
  narrowed: { tactic?: string; label: string } | null;
}

function shownOf(groups: readonly TacticGroup[], narrowed: Narrowed): Shown {
  const all = { groups: groups.filter((g) => g.hypotheses.length > 0), narrowed: null };
  if (narrowed === null) return all;
  if (narrowed === "waiting") {
    const waiting = groups
      .map((g) => ({ ...g, hypotheses: g.hypotheses.filter(waits) }))
      .filter((g) => g.hypotheses.length > 0);
    return waiting.length ? { groups: waiting, narrowed: { label: "what is waiting" } } : all;
  }
  const only = groups.find((g) => g.id === narrowed.tactic);
  return only ? { groups: [only], narrowed: { tactic: only.id, label: only.name } } : all;
}

interface HypothesesProps {
  list: PlanList;
  requirements: readonly PlanRequirement[] | null;
  source: PlanSource;
}

function Hypotheses({ list, requirements, source }: HypothesesProps): ReactElement {
  const groups = tacticGroups(list);
  const [narrowed, setNarrowed] = useState<Narrowed>(null);
  const shown = shownOf(groups, narrowed);
  const [editing, setEditing] = useState<Editing | null>(null);
  const folds = useTacticFolds(
    groups.filter((g) => g.hypotheses.length > 0).map((g) => g.id),
    list.hypotheses.length,
  );
  const title = useRef<HTMLHeadingElement | null>(null);
  const keepFocus = useFocusKept(title);
  const narrow = (to: Narrowed): void => {
    setNarrowed(to);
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
      <TacticStrip
        groups={groups}
        chosen={shown.narrowed?.tactic}
        onChoose={(tactic) => setNarrowed(tactic === undefined ? null : { tactic })}
      />
      <section className="plan-hypotheses" aria-labelledby="plan-hypotheses-title" onFocus={keepFocus}>
        <ListHead groups={groups} shown={shown} folds={folds} onNarrow={narrow} titleRef={title} />
        <div className="panel plan-list">
          {shown.groups.length > 0 ? (
            shown.groups.map((g) => (
              <TacticSection
                key={g.id}
                g={g}
                plan={plan}
                folded={!shown.narrowed && folds.folded.has(g.id)}
                onFold={shown.narrowed ? undefined : () => folds.toggle(g.id)}
                onAdd={narrowed === "waiting" ? undefined : () => setEditing({ tactic: g.id })}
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
  shown: Shown;
  folds: TacticFolds;
  onNarrow: (to: Narrowed) => void;
  titleRef: RefObject<HTMLHeadingElement | null>;
}

/** The list's heading, how many hypotheses it shows and how many wait (a button that shows those alone), what it is
 * narrowed to (a button that shows them all again), and a button that folds or opens every tactic. */
function ListHead({ groups, shown, folds, onNarrow, titleRef }: ListHeadProps): ReactElement {
  const { narrowed } = shown;
  const waiting = sumOf(groups, (g) => g.waiting);
  return (
    <div className="plan-section-head plan-list-head">
      <h2 id="plan-hypotheses-title" ref={titleRef} tabIndex={-1}>
        Hypotheses
      </h2>
      <span className="plan-meta">{countOf(groups, shown)}</span>
      {waiting > 0 && !narrowed && (
        <button
          type="button"
          className="plan-link-button plan-meta-link"
          aria-label={`${waiting} waiting for approval: show only these`}
          onClick={() => onNarrow("waiting")}
        >
          {waiting} waiting for approval
        </button>
      )}
      <span className="spacer" />
      {narrowed && (
        <Button size="sm" aria-label={`Only ${narrowed.label}: show every hypothesis`} onClick={() => onNarrow(null)}>
          Only {narrowed.label}
          <X size={13} aria-hidden />
        </Button>
      )}
      {!narrowed && folds.several && (
        <Button size="sm" variant="ghost" onClick={folds.toggleAll}>
          {folds.allFolded ? "Open every tactic" : "Fold every tactic"}
        </Button>
      )}
    </div>
  );
}

function sumOf(groups: readonly TacticGroup[], of: (g: TacticGroup) => number): number {
  return groups.reduce((n, g) => n + of(g), 0);
}

/** "12 hypotheses", those suggested left out; "3 of 12 hypotheses" while the list is narrowed; nothing while there are
 * none. */
function countOf(groups: readonly TacticGroup[], { groups: shown, narrowed }: Shown): string {
  const all = sumOf(groups, (g) => g.current);
  if (all === 0) return "";
  if (!narrowed) return hypothesesCount(all);
  const some = sumOf(shown, (g) => g.hypotheses.filter((h) => h.state === "current").length);
  return `${some} of ${hypothesesCount(all)}`;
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
