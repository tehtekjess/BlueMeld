// What a team's plan lists under its top (SPEC 2.21): every ATT&CK tactic as a cell, then the hypotheses with their
// questions, by tactic, or the questions by priority; and the investigations that serve none of those.
import { useState, type ReactElement } from "react";
import { usePlanRequirements } from "../requirements/data";
import type { PlanList, PlanRequirement } from "../types";
import { cx } from "../ui/cx";
import { Loading } from "../ui/Loading";
import { QueryView } from "../ui/QueryView";
import { usePlanList, type PlanSource } from "./listData";
import { NothingListed } from "./NothingListed";
import { PlanByPriority } from "./PlanByPriority";
import { PlanByTactic } from "./PlanByTactic";
import { PlanDialogs, type PlanDialog } from "./PlanDialogs";
import { LIST_TITLE_ID, PlanListHead } from "./PlanListHead";
import { usePlanRows } from "./planRows";
import { isBlank } from "./planShown";
import { TacticStrip } from "./TacticStrip";
import { useFocusKept } from "./useFocusKept";
import { useListView } from "./useListView";
import { UnlinkedInvestigations } from "./UnlinkedInvestigations";
import { useListedBoardsLive } from "./useBoardsLive";
import { useRevealed } from "./useRevealed";
import "./plan-list.css";
import "./plan-questions.css";

interface PlanListsProps {
  source: PlanSource;
  /** How often to read the plan again, in an area no live message reaches when a team files a TTP report. Until then
   * it follows the investigations that work its questions, one by one. */
  pollMs?: number;
}

/** The plan's tactics, hypotheses and questions, once both they and the requirements they name have loaded. */
export function PlanLists({ source, pollMs }: PlanListsProps): ReactElement {
  const list = usePlanList(source.planKey, source.team.id, pollMs);
  const requirements = usePlanRequirements(source.listKey, source.team.id);
  const worked = list.data?.questions.flatMap((q) => q.investigations) ?? [];
  useListedBoardsLive(source.planKey, pollMs === undefined ? [] : worked);
  if (requirements.isPending && !list.isError) return <Loading />;
  return (
    <QueryView query={list} errorTitle="Could not load the hypotheses and questions">
      {(l) => <Lists list={l} requirements={requirements.data?.requirements ?? null} source={source} />}
    </QueryView>
  );
}

interface ListsProps {
  list: PlanList;
  requirements: readonly PlanRequirement[] | null;
  source: PlanSource;
}

/** Whether the reader can link an investigation to a question: the plan has one. */
function linkable({ links, questions }: PlanList): boolean {
  return links && questions.some((q) => q.state === "current");
}

function Lists({ list, requirements, source }: ListsProps): ReactElement {
  const [dialog, setDialog] = useState<PlanDialog | null>(null);
  const plan = usePlanRows({ list, requirements, source, open: setDialog });
  const at = useListView(plan);
  const { view, shown, filter, narrow, folds, levels, title } = at;
  useRevealed(list, at);
  const keepsFocus = useFocusKept(title);
  return (
    <>
      <TacticStrip groups={plan.groups} chosen={filter.tactic} onChoose={(tactic) => narrow({ tactic })} />
      <div className="plan-lower" {...keepsFocus}>
        <section className="plan-lists" aria-labelledby={LIST_TITLE_ID}>
          <PlanListHead
            plan={plan}
            shown={shown}
            view={view}
            onView={at.setView}
            filter={filter}
            onFilter={narrow}
            folds={folds}
            onWaiting={at.showWaiting}
            onAll={at.showAll}
            titleRef={title}
          />
          <div className={cx("panel plan-list", !filter.mine && "marks-mine")}>
            {isBlank(shown, view) && (
              <NothingListed view={view} filter={shown.narrowed} plan={plan} onAll={at.showAll} />
            )}
            {!isBlank(shown, view) && view === "tactic" && <PlanByTactic shown={shown} plan={plan} folds={folds} />}
            {!isBlank(shown, view) && view === "priority" && (
              <PlanByPriority shown={shown} plan={plan} folds={levels} />
            )}
          </div>
        </section>
        <UnlinkedInvestigations
          investigations={list.unlinked}
          boardPath={plan.boardPath}
          onLink={linkable(list) ? (inv) => setDialog({ kind: "serves", inv }) : undefined}
        />
      </div>
      {dialog && <PlanDialogs dialog={dialog} source={source} list={list} onClose={() => setDialog(null)} />}
    </>
  );
}
