import type { ReactElement } from "react";
import type { PlanQuestionInvestigation, TechQuestion, TechStep } from "../types";
import { FilterChecklist } from "../ui/FilterChecklist";
import { QueryView } from "../ui/QueryView";
import { cardChoices } from "./cards";
import { LinkDialog } from "./LinkDialog";
import type { PlanSource } from "./listData";
import { LongText } from "./LongText";
import { useBoardCards, type TechChanges } from "./techData";
import { stepsOf } from "./techState";
import { useCardsLive } from "./useBoardsLive";
import { useInvestigationNoun } from "./useInvestigationNoun";
import { useLinkPicks } from "./useLinkPicks";

export interface CiteCardsProps {
  /** The technical question, its query, and the investigation that works it, as they were when this opened. */
  t: TechQuestion;
  k: TechStep;
  inv: PlanQuestionInvestigation;
  /** The technical questions as they are. */
  rows: readonly TechQuestion[];
  source: PlanSource;
  changes: TechChanges;
  onClose: () => void;
}

/** Choosing which cards of the investigation what came of a query cites. Somebody else may cite others meanwhile, or
 * take the query out, or its technical question out of the investigation: then it says so, and nothing can be saved. */
export function CiteCards({ t, k, inv, rows, source, changes, onClose }: CiteCardsProps): ReactElement {
  const noun = useInvestigationNoun();
  const cards = useBoardCards(source, inv.id);
  useCardsLive(source.planKey, inv.id);
  const row = rows.find((r) => r.id === t.id);
  const now = row?.investigation?.id === inv.id ? stepsOf(row).find((x) => x.id === k.id) : undefined;
  const choices = cards.data && cardChoices(cards.data);
  const picks = useLinkPicks(
    (now ?? k).cards.map((card) => card.id),
    choices,
  );
  return (
    <LinkDialog
      title="Cite cards"
      about={<LongText text={k.what} className="plan-tech-query" />}
      picks={picks}
      saved="Cited cards saved"
      stopped={now ? undefined : `Somebody took this out of #${inv.number} meanwhile, so it can't cite its cards now.`}
      onSave={(change) => changes.cite(k.id, change)}
      onClose={onClose}
    >
      <QueryView query={cards} errorTitle={`Could not load the ${noun.one}'s cards`}>
        {() => (
          <FilterChecklist
            legend={`The cards on #${inv.number} that show its result`}
            items={choices ?? []}
            chosen={picks.chosen}
            onChange={picks.choose}
            find="Find a card"
            none={`#${inv.number} has no cards to cite yet.`}
          />
        )}
      </QueryView>
    </LinkDialog>
  );
}
