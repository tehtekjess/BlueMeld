import type { ReactElement } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMe } from "../auth";
import { usePlanList, type PlanSource } from "./listData";
import { addressOf } from "./planAddress";
import { NO_FILTER } from "./planFilter";
import { LIST_TITLE_ID } from "./PlanListHead";
import { isOpen } from "./questions";

/** The list starts well down the page, under the plan's top: bring its heading to the top of the window. */
function goToList(): void {
  const title = document.getElementById(LIST_TITLE_ID);
  title?.scrollIntoView({ block: "start" });
  title?.focus({ preventScroll: true });
}

/** Beside what the page is, at its top: how many of the reader's own questions are left to answer, a link to them in
 * the order they are worked. Nothing for a reader who has none. */
export function YourQuestions({ source }: { source: PlanSource }): ReactElement | null {
  const me = useMe().user.id;
  const [params] = useSearchParams();
  const { data } = usePlanList(source.planKey, source.team.id);
  const yours = (data?.questions ?? []).filter((q) => q.state === "current" && isOpen(q) && q.owner?.id === me).length;
  if (yours === 0) return null;
  const at = addressOf({ view: "priority", filter: { ...NO_FILTER, open: true, mine: true } }, params);
  return (
    <>
      {" "}
      <Link to={{ search: at.toString() }} onClick={goToList}>
        {yours} of your questions {yours === 1 ? "is" : "are"} still open
      </Link>
    </>
  );
}
