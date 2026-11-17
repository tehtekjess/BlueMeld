// The Summary tab's checks: the searches that found nothing, or couldn't be run, so nobody runs one again.
import type { ReactElement } from "react";
import { SearchX } from "lucide-react";
import { CheckList } from "@shared/board/CheckList";
import { checksOf } from "@shared/board/checks";
import type { Card } from "@shared/types";
import { Button } from "@shared/ui/Button";
import { Section } from "@shared/ui/Section";
import { Term } from "@shared/ui/Term";
import { useBoardCtx } from "../ctx";
import { queryStatus, type QueryLike } from "./queryStatus";

/** The board's cards as the page loaded them for the stream: the list reads them, never loads its own (a second
 * load would refetch the stream's failed one each time the tab opens). */
export interface CardsQuery extends QueryLike {
  data: readonly Card[] | undefined;
}

export interface ChecksSectionProps {
  cards: CardsQuery;
  /** Log a check. */
  onCheck: () => void;
}

/** The board's checks, oldest first; a click shows a check's card in the stream. The team logs one here too. */
export function ChecksSection({ cards, onCheck }: ChecksSectionProps): ReactElement {
  const b = useBoardCtx();
  const checks = checksOf(cards.data ?? []);
  const canWrite = b.perms.team && b.perms.can_post;
  const state = queryStatus(cards, {
    errorTitle: "Could not load the checks",
    isEmpty: !checks.length,
    empty: (
      <p className="rsec-prompt">
        No checks yet. When a search finds nothing, or can't be run, log it so nobody runs it again.
      </p>
    ),
  });
  return (
    <Section
      title={<Term id="check">Checks</Term>}
      count={checks.length}
      actions={
        canWrite && (
          <Button size="sm" variant="ghost" icon={<SearchX size={13} />} onClick={onCheck}>
            Log a check
          </Button>
        )
      }
    >
      {state ?? <CheckList checks={checks} onPick={b.focusCard} />}
    </Section>
  );
}
