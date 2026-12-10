// What a team's plan lists under its top (SPEC 2.21): every ATT&CK tactic as a cell, then the hypotheses with their
// questions, by tactic, or the questions by priority.
import { useRef, useState, type ReactElement, type RefObject } from "react";
import { CircleHelp, ListTree, Plus } from "lucide-react";
import { usePlanRequirements } from "../requirements/data";
import type { PlanList, PlanRequirement } from "../types";
import { Button } from "../ui/Button";
import { Empty } from "../ui/Empty";
import { Loading } from "../ui/Loading";
import { QueryView } from "../ui/QueryView";
import { addLabel } from "./hypotheses";
import { usePlanList, type PlanSource } from "./listData";
import { PlanByPriority } from "./PlanByPriority";
import { PlanByTactic } from "./PlanByTactic";
import { PlanDialogs, type PlanDialog } from "./PlanDialogs";
import { LIST_TITLE_ID, PlanListHead } from "./PlanListHead";
import { usePlanRows, type PlanRows } from "./planRows";
import { isLong, shownOf, waitingCount, type Narrowed, type PlanView, type Shown } from "./planShown";
import { TacticStrip } from "./TacticStrip";
import { useFocusKept } from "./useFocusKept";
import { UNDER_REQUIREMENTS, useTacticFolds, type TacticFolds } from "./useTacticFolds";
import "./plan-list.css";
import "./plan-questions.css";

interface PlanListsProps {
  source: PlanSource;
  /** How often to read the plan again, in an area no live message reaches when a team files a TTP report. */
  pollMs?: number;
}

/** The plan's tactics, hypotheses and questions, once both they and the requirements they name have loaded. */
export function PlanLists({ source, pollMs }: PlanListsProps): ReactElement {
  const list = usePlanList(source.planKey, source.team.id, pollMs);
  const requirements = usePlanRequirements(source.listKey, source.team.id);
  if (requirements.isPending && !list.isError) return <Loading />;
  return (
    <QueryView query={list} errorTitle="Could not load the hypotheses and questions">
      {(l) => <Lists list={l} requirements={requirements.data?.requirements ?? null} source={source} />}
    </QueryView>
  );
}

/** The groups the list has when all of it shows, by id: each tactic with a hypothesis, then the questions asked under
 * a requirement. */
function groupIds(all: Shown): string[] {
  return [...all.groups.map((g) => g.id), ...(all.loose.length ? [UNDER_REQUIREMENTS] : [])];
}

interface ListsProps {
  list: PlanList;
  requirements: readonly PlanRequirement[] | null;
  source: PlanSource;
}

function Lists({ list, requirements, source }: ListsProps): ReactElement {
  const [dialog, setDialog] = useState<PlanDialog | null>(null);
  const plan = usePlanRows({ list, requirements, source, open: setDialog });
  const view = useListView(plan);
  const { shown, narrow, title } = view;
  const keepsFocus = useFocusKept(title);
  return (
    <>
      <TacticStrip
        groups={plan.groups}
        chosen={shown.narrowed?.tactic}
        onChoose={(tactic) => narrow(tactic === undefined ? null : { tactic })}
      />
      <section className="plan-lists" aria-labelledby={LIST_TITLE_ID} {...keepsFocus}>
        <PlanListHead
          list={list}
          shown={shown}
          view={view.view}
          onView={view.setView}
          folds={view.folds}
          onWaiting={view.showWaiting}
          onAll={view.showAll}
          titleRef={title}
        />
        <div className="panel plan-list">
          {view.view === "tactic" ? <ByTactic plan={plan} {...view} /> : <ByPriority plan={plan} {...view} />}
        </div>
      </section>
      {dialog && <PlanDialogs dialog={dialog} source={source} list={list} onClose={() => setDialog(null)} />}
    </>
  );
}

interface ListView {
  view: PlanView;
  setView: (v: PlanView) => void;
  shown: Shown;
  folds: TacticFolds;
  onlyWaiting: boolean;
  narrow: (to: Narrowed) => void;
  /** Show only what waits for approval: by tactic, as hypotheses wait too. */
  showWaiting: () => void;
  showAll: () => void;
  /** The list's heading, which takes the focus when the button pressed goes away. */
  title: RefObject<HTMLHeadingElement | null>;
}

/** How the list is arranged, what it is narrowed to, and which of its groups are folded. */
function useListView({ list, groups }: PlanRows): ListView {
  const [view, setView] = useState<PlanView>("tactic");
  const [narrowed, setNarrowed] = useState<Narrowed>(null);
  // the last thing waiting was decided: what is suggested later doesn't narrow the list again by itself
  if (narrowed === "waiting" && waitingCount(list) === 0) setNarrowed(null);
  const folds = useTacticFolds(groupIds(shownOf(list, groups, null)), isLong(list));
  const title = useRef<HTMLHeadingElement | null>(null);
  const shown = shownOf(list, groups, narrowed);
  return {
    view,
    setView,
    shown,
    folds,
    onlyWaiting: narrowed === "waiting" && shown.narrowed !== null,
    narrow: setNarrowed,
    showWaiting: () => {
      setView("tactic");
      setNarrowed("waiting");
      title.current?.focus();
    },
    showAll: () => {
      setNarrowed(null);
      title.current?.focus();
    },
    title,
  };
}

type ViewProps = Pick<ListView, "shown" | "folds" | "onlyWaiting"> & { plan: PlanRows };

function ByTactic({ shown, folds, onlyWaiting, plan }: ViewProps): ReactElement {
  if (shown.groups.length > 0 || shown.loose.length > 0)
    return <PlanByTactic shown={shown} plan={plan} folds={folds} onlyWaiting={onlyWaiting} />;
  return (
    <Empty
      icon={<ListTree size={28} />}
      title="No hypotheses yet"
      term="hypothesis"
      action={<AddButton label={addLabel(plan.reader.decides)} onClick={() => plan.open({ kind: "hypothesis" })} />}
    >
      Write down what you think the actor did at each stage, under its tactic, and why you think so.
    </Empty>
  );
}

function ByPriority({ shown, plan }: ViewProps): ReactElement {
  if (shown.questions.length > 0)
    return (
      <PlanByPriority questions={shown.questions} plan={plan} moves={plan.reader.orders && shown.narrowed === null} />
    );
  if (shown.narrowed) return <Empty icon={<CircleHelp size={28} />} title={noneOf(shown.narrowed)} />;
  return (
    <Empty
      icon={<CircleHelp size={28} />}
      title="No questions yet"
      action={
        <AddButton
          label={addLabel(plan.reader.decides, "a question")}
          onClick={() => plan.open({ kind: "question" })}
        />
      }
    >
      Ask what would show whether each hypothesis holds. The questions are worked in this order, the high ones first.
    </Empty>
  );
}

/** What the list says by priority when no question shows of what it is narrowed to. */
function noneOf(narrowed: NonNullable<Shown["narrowed"]>): string {
  return narrowed.tactic === undefined ? "No question is waiting for approval" : `No questions under ${narrowed.label}`;
}

function AddButton({ label, onClick }: { label: string; onClick: () => void }): ReactElement {
  return (
    <Button size="sm" icon={<Plus size={14} />} onClick={onClick}>
      {label}
    </Button>
  );
}
