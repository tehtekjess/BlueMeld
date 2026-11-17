import type { ReactElement } from "react";
import { useLabels } from "@shared/auth";
import { CardView } from "@shared/board/CardView";
import type { Card, TimelineEvent } from "@shared/types";
import { LoadError } from "@shared/ui/LoadError";
import { QueryState, type QueryLike } from "@shared/ui/QueryState";
import { type BoardMaps, eventOf, isRefused, replyTargetOf } from "./data";

/** The question's board: its cards and its timeline events (which event cards show). */
export interface BoardQueries {
  cards: QueryLike<Card[]>;
  events: QueryLike<TimelineEvent[]>;
}

export interface ThreadConversationProps {
  /** The question's card on the board, when the question was asked from one. */
  questionId: string | null;
  /** The board's cards and events; null when the question was asked without a board. */
  board: BoardQueries | null;
  maps: BoardMaps;
}

/** The question card, the card it asks about, and the replies to it. */
export function ThreadConversation({ questionId, board, maps }: ThreadConversationProps): ReactElement {
  const labels = useLabels();
  const question = questionId ? maps.cardById.get(questionId) : undefined;
  const context = question ? replyTargetOf(question, maps) : undefined;
  const replies = (board?.cards.data ?? []).filter((c) => c.reply_to_id === questionId && c.id !== questionId);
  return (
    <section className="gd-conversation">
      {board && <BoardState cards={board.cards} events={board.events} />}
      {question && (
        <CardView card={question} labels={labels} selected chipsDisabled replyTo={replyTargetOf(question, maps)} />
      )}
      {context && (
        <div className="small">
          <span className="muted">Asked about a card on the board:</span>
          <div className="gd-context-card">
            <CardView card={context} labels={labels} event={eventOf(context, maps)} chipsDisabled />
          </div>
        </div>
      )}
      {replies.map((c) => (
        <div key={c.id} className="gd-reply">
          <CardView card={c} labels={labels} event={eventOf(c, maps)} chipsDisabled />
        </div>
      ))}
    </section>
  );
}

/**
 * The board's load state above the conversation: a warning when the board is refused (no longer
 * readable), Loading or a load error with Try again for its cards, and a load error with Try again for
 * its timeline (without it, event cards show only their text). Nothing once both have loaded.
 */
function BoardState({ cards, events }: BoardQueries): ReactElement | null {
  if (isRefused(cards.error))
    return (
      <div className="callout callout-warn small">
        The board is no longer readable from here (the question may have been resolved).
      </div>
    );
  if (cards.data === undefined) return <QueryState query={cards} errorTitle="Could not load the board" />;
  if (events.isError && events.data === undefined && !isRefused(events.error))
    return (
      <LoadError
        error={events.error}
        title="Could not load the board's timeline"
        onRetry={() => void events.refetch()}
      />
    );
  return null;
}
