// What the plan's list says in place of its rows when it has none to show (SPEC 2.21): that nothing is on the plan yet,
// with the first thing to do; or that nothing matches what it is narrowed to, with the way back.
import type { ReactElement } from "react";
import { CircleHelp, ListTree, Plus } from "lucide-react";
import { plural } from "../format";
import { Button } from "../ui/Button";
import { Empty } from "../ui/Empty";
import { addLabel, tacticNameIn } from "./hypotheses";
import { filtersOn, type PlanFilter } from "./planFilter";
import type { PlanRows } from "./planRows";
import type { PlanView } from "./planShown";
import { isOpen } from "./questions";

export interface NothingListedProps {
  view: PlanView;
  /** What the list is narrowed to, if it is. */
  filter: PlanFilter | null;
  plan: PlanRows;
  /** Show everything again. */
  onAll: () => void;
}

export function NothingListed({ view, filter, plan, onAll }: NothingListedProps): ReactElement {
  if (filter) return <NothingMatches filter={filter} view={view} plan={plan} onAll={onAll} />;
  return view === "tactic" ? <NoHypotheses plan={plan} /> : <NoQuestions plan={plan} />;
}

/** That nothing matches, in words of its own where only one filter is on, or the two a hunter works by. */
function noneOf({ filter, view, plan }: Omit<NothingListedProps, "onAll"> & { filter: PlanFilter }): string {
  const said: Readonly<Record<string, string>> = {
    open: view === "tactic" ? "Nothing is still open" : "No question is still open",
    mine: "None of the questions is yours yet",
    "open mine": "You have no open questions",
    tactic: `No questions under ${tacticNameIn(plan.groups, filter.tactic ?? "")}`,
    waiting: "No question is waiting for approval",
  };
  return said[filtersOn(filter).join(" ")] ?? "Nothing matches these filters";
}

/** For someone who has none of their own to work on: how many are still nobody's. */
function nobodys({ filter, plan }: NothingListedProps & { filter: PlanFilter }): string {
  const free = plan.list.questions.filter((q) => q.state === "current" && isOpen(q) && q.owner === null).length;
  if (!filter.mine || free === 0) return "";
  return `${plural(free, "open question")} on the plan ${free === 1 ? "has" : "have"} no owner yet.`;
}

function NothingMatches(props: NothingListedProps & { filter: PlanFilter }): ReactElement {
  return (
    <Empty
      icon={<CircleHelp size={28} />}
      title={noneOf(props)}
      action={
        <Button size="sm" onClick={props.onAll}>
          Show the whole plan
        </Button>
      }
    >
      {nobodys(props)}
    </Empty>
  );
}

function NoHypotheses({ plan }: { plan: PlanRows }): ReactElement {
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

function NoQuestions({ plan }: { plan: PlanRows }): ReactElement {
  return (
    <Empty
      icon={<CircleHelp size={28} />}
      title="No questions yet"
      term="question"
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

function AddButton({ label, onClick }: { label: string; onClick: () => void }): ReactElement {
  return (
    <Button size="sm" icon={<Plus size={14} />} onClick={onClick}>
      {label}
    </Button>
  );
}
