import { useState, type ReactElement } from "react";
import { Plus } from "lucide-react";
import { Button } from "../ui/Button";
import { addLabel } from "./hypotheses";
import { HypothesisDialog } from "./HypothesisDialog";
import { usePlanList, type PlanSource } from "./listData";

/** The plan page's one primary button, in its heading: add a hypothesis, or suggest one. It shows once the plan has
 * loaded, which says whether the reader decides. */
export function AddHypothesis({ source }: { source: PlanSource }): ReactElement | null {
  const list = usePlanList(source.planKey, source.team.id).data;
  const [adding, setAdding] = useState(false);
  if (!list) return null;
  return (
    <>
      <Button variant="primary" icon={<Plus size={15} />} onClick={() => setAdding(true)}>
        {addLabel(list.decides)}
      </Button>
      {adding && <HypothesisDialog source={source} list={list} onClose={() => setAdding(false)} />}
    </>
  );
}
