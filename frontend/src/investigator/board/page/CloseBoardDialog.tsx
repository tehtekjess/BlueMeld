import type { ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@shared/api";
import { useBoardPlan } from "@shared/plan/linkData";
import { questionChoices } from "@shared/plan/links";
import { usePlanList } from "@shared/plan/listData";
import { ServedQuestions } from "@shared/plan/ServedQuestions";
import { useLinkPicks } from "@shared/plan/useLinkPicks";
import { Confirm } from "@shared/ui/Confirm";
import { qk } from "../../data";
import type { DialogEnv } from "./BoardModals";

/** Closing the board, with which of the plan's questions it served: its links change as it closes, or stay as they are
 * when nothing was ticked or unticked. */
export function CloseBoardDialog({ env }: { env: DialogEnv }): ReactElement {
  const client = useQueryClient();
  const planKey = qk.plan(env.wsId);
  const list = usePlanList(planKey, env.wsId);
  const plan = useBoardPlan(planKey, env.invId);
  const picks = useLinkPicks(
    (plan.data?.questions ?? []).map((q) => q.id),
    list.data && questionChoices(list.data),
  );
  return (
    <Confirm
      title="Close this board?"
      body={
        <div className="checklist-form">
          <p>Work stops on it; its TTP reports and action requests carry on, and a lead can reopen it.</p>
          <ServedQuestions list={list} plan={plan} picks={picks} />
        </div>
      }
      optionalText="Why (optional, recorded on the board)"
      confirmLabel="Close"
      onConfirm={async (reason) => {
        const served = picks.changed && { plan_questions: picks.change };
        await api.post(`/investigations/${env.invId}/close`, { reason, ...served });
        void client.invalidateQueries({ queryKey: planKey });
        await env.changed();
      }}
      onClose={env.close}
    />
  );
}
