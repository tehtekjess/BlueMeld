import type { ReactElement } from "react";
import type { PlanInvestigation } from "../types";
import { FilterChecklist } from "../ui/FilterChecklist";
import { QueryView } from "../ui/QueryView";
import { LinkDialog } from "./LinkDialog";
import { useLinkChanges } from "./linkData";
import { investigationName, questionChoices } from "./links";
import { usePlanList, type PlanSource } from "./listData";
import { UnlinkNote } from "./UnlinkNote";
import { useInvestigationNoun } from "./useInvestigationNoun";
import { useLinkPicks } from "./useLinkPicks";

export interface LinkQuestionsProps {
  inv: Pick<PlanInvestigation, "id" | "number" | "title">;
  /** The questions it serves now, by id. */
  linked: readonly string[];
  source: PlanSource;
  onClose: () => void;
}

/** Choosing which questions on the plan an investigation serves. */
export function LinkQuestions({ inv, linked, source, onClose }: LinkQuestionsProps): ReactElement {
  const { planKey, team } = source;
  const noun = useInvestigationNoun();
  const list = usePlanList(planKey, team.id);
  const changes = useLinkChanges(planKey, team.id);
  const picks = useLinkPicks(linked, list.data && questionChoices(list.data));
  return (
    <LinkDialog
      title={`Link questions to this ${noun.one}`}
      about={investigationName(inv)}
      picks={picks}
      onSave={(change) => changes.ofBoard(inv.id, change)}
      onClose={onClose}
    >
      <QueryView query={list} errorTitle="Could not load the questions">
        {(plan) => (
          <FilterChecklist
            legend="The questions it serves"
            items={questionChoices(plan)}
            chosen={picks.chosen}
            onChange={picks.choose}
            find="Find a question"
            none="The plan has no questions yet."
          />
        )}
      </QueryView>
      <UnlinkNote picks={picks} />
    </LinkDialog>
  );
}
