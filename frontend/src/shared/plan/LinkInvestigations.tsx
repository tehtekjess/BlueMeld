import type { ReactElement } from "react";
import { FilterChecklist } from "../ui/FilterChecklist";
import { QueryView } from "../ui/QueryView";
import type { QuestionDialogProps } from "./AnswerQuestionDialog";
import { LinkDialog } from "./LinkDialog";
import { useLinkable, useLinkChanges } from "./linkData";
import { investigationChoices } from "./links";
import { UnlinkNote } from "./UnlinkNote";
import { useInvestigationNoun } from "./useInvestigationNoun";
import { useLinkPicks } from "./useLinkPicks";

/** Choosing which of the team's investigations work a question. */
export function LinkInvestigations({ q, source, onClose }: QuestionDialogProps): ReactElement {
  const { planKey, team } = source;
  const noun = useInvestigationNoun();
  const all = useLinkable(planKey, team.id);
  const changes = useLinkChanges(planKey, team.id);
  const picks = useLinkPicks(
    q.investigations.map((inv) => inv.id),
    all.data,
  );
  return (
    <LinkDialog
      title={`Link ${noun.many} to this question`}
      about={q.text}
      picks={picks}
      onSave={(change) => changes.ofQuestion(q.id, change)}
      onClose={onClose}
    >
      <QueryView query={all} errorTitle={`Could not load the ${noun.many}`}>
        {(list) => (
          <FilterChecklist
            legend={`The ${noun.many} that work it`}
            items={investigationChoices(list)}
            chosen={picks.chosen}
            onChange={picks.choose}
            find={`Find ${noun.a}`}
            none={`The team has no ${noun.many} yet.`}
          />
        )}
      </QueryView>
      <UnlinkNote picks={picks} />
    </LinkDialog>
  );
}
