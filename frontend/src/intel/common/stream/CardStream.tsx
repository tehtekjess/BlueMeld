import { useEffect, useMemo, useRef, type ReactElement, type ReactNode } from "react";
import { MessageSquareReply, MessagesSquare } from "lucide-react";
import { useLabels } from "@shared/auth";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { queryFailed } from "@shared/ui/QueryState";
import { Loading } from "@shared/ui/Loading";
import { CardView } from "@shared/board/CardView";
import { TtpKey } from "@shared/ttp/TtpKey";
import type { Card, Suggestion } from "@shared/types";
import { useBoardCards, useBoardEvents, useBoardTtps } from "./data";

/** How close to the bottom (px) the reader must be for new cards to scroll into view. */
const NEAR_BOTTOM_PX = 160;

interface CardStreamProps {
  invId: string;
  /** Narrow the stream to one TTP report's thread. */
  onlyTtp?: string | null;
  onReply?: (c: Card) => void;
  cardActions?: (c: Card) => ReactNode;
  scrollable?: boolean;
}

/** The card stream, oldest first, scrolled to the newest. Cards anchored to a TTP report show
 * its key; `onlyTtp` narrows the stream to one report's thread. */
export function CardStream({ invId, onlyTtp, onReply, cardActions, scrollable = true }: CardStreamProps): ReactElement {
  const labels = useLabels();
  const cards = useBoardCards(invId);
  const events = useBoardEvents(invId);
  const ttps = useBoardTtps(invId);
  const ref = useRef<HTMLDivElement | null>(null);
  const first = useRef(true);
  const shownCount = useRef<number | null>(null);
  const byId = useMemo(() => new Map((cards.data ?? []).map((c) => [c.id, c])), [cards.data]);
  const evById = useMemo(() => new Map((events.data ?? []).map((e) => [e.id, e])), [events.data]);
  const keyById = useMemo(() => new Map((ttps.data ?? []).map((t) => [t.id, t.key])), [ttps.data]);
  const shown = (cards.data ?? []).filter(
    (c) => !onlyTtp || c.ttp_report_id === onlyTtp || suggestionTtp(c) === onlyTtp,
  );
  // Runs when the number of shown cards changes: scroll to the newest on the first load, and
  // when a card arrives while the reader is near the bottom.
  useEffect(() => {
    if (shownCount.current === shown.length) return;
    shownCount.current = shown.length;
    const el = ref.current;
    if (!el || !cards.data || !scrollable) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
    if (first.current || nearBottom) {
      el.scrollTop = el.scrollHeight;
      first.current = false;
    }
  });
  if (queryFailed(cards))
    return <LoadError error={cards.error} onRetry={() => cards.refetch()} title="Could not load the board's cards" />;
  if (cards.isLoading) return <Loading />;
  const anchorOf = (c: Card) => {
    const key = c.ttp_report_id ? keyById.get(c.ttp_report_id) : undefined;
    return key ? <TtpKey k={key} /> : undefined;
  };
  return (
    <div className={scrollable ? "reader-cards" : "reader-cards static"} ref={ref}>
      {!shown.length && (
        <Empty
          icon={<MessagesSquare size={28} />}
          title={onlyTtp ? "No cards on this report yet" : "The board is empty"}
        />
      )}
      {shown.map((c) => (
        <CardView
          key={c.id}
          card={c}
          labels={labels}
          event={c.event_id ? evById.get(c.event_id) : null}
          chipsDisabled
          replyTo={c.reply_to_id ? byId.get(c.reply_to_id) : null}
          anchor={anchorOf(c)}
          actions={
            <>
              {cardActions?.(c)}
              {onReply && c.kind !== "system" && (
                <Button
                  variant="ghost"
                  size="sm"
                  icon={<MessageSquareReply size={13} />}
                  title="Reply in thread"
                  aria-label="Reply in thread"
                  onClick={() => onReply(c)}
                />
              )}
            </>
          }
        />
      ))}
    </div>
  );
}

/** The report a Management suggestion card is about. */
function suggestionTtp(c: Card): string | undefined {
  const suggestion = c.meta.suggestion as Suggestion | undefined;
  return suggestion?.ttp_report_id;
}
