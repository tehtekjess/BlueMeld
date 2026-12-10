import { useState, type ReactElement } from "react";
import { ChevronDown } from "lucide-react";
import { ActionMenu } from "../ui/ActionMenu";
import { addLabel } from "./hypotheses";
import { usePlanList, type PlanSource } from "./listData";
import { PlanDialogs, type PlanDialog } from "./PlanDialogs";

/** The plan page's one primary button, in its heading: a menu that adds a hypothesis or a question, or suggests one.
 * It shows once the plan has loaded, which says whether the reader decides. */
export function AddToPlan({ source }: { source: PlanSource }): ReactElement | null {
  const list = usePlanList(source.planKey, source.team.id).data;
  const [adding, setAdding] = useState<PlanDialog | null>(null);
  if (!list) return null;
  const { decides } = list;
  return (
    <>
      <ActionMenu
        align="right"
        button={{
          content: (
            <>
              {decides ? "Add" : "Suggest"}
              <ChevronDown size={15} aria-hidden />
            </>
          ),
          label: decides ? "Add to the plan" : "Suggest for the plan",
          variant: "primary",
        }}
        groups={[
          {
            actions: [
              { label: addLabel(decides), onPick: () => setAdding({ kind: "hypothesis" }) },
              { label: addLabel(decides, "a question"), onPick: () => setAdding({ kind: "question" }) },
            ],
          },
        ]}
      />
      {adding && <PlanDialogs dialog={adding} source={source} list={list} onClose={() => setAdding(null)} />}
    </>
  );
}
