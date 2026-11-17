import type { ReactElement } from "react";
import { CheckList } from "@shared/board/CheckList";
import { checksOf } from "@shared/board/checks";
import type { Card } from "@shared/types";
import { Empty } from "@shared/ui/Empty";

/** The team's checks on the live board: what each looked for, where, over which span, and what came of it. */
export function LiveChecks({ cards }: { cards: readonly Card[] }): ReactElement {
  const checks = checksOf(cards);
  if (!checks.length)
    return (
      <Empty title="No checks logged yet">A search the team ran that found nothing, or couldn't run, shows here.</Empty>
    );
  return (
    <div className="panel panel-pad">
      <CheckList checks={checks} />
    </div>
  );
}
