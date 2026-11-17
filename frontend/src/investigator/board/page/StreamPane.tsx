// The left pane: the stream of cards, the selection bar, and the composer.
import type { ReactElement } from "react";
import { toast } from "@shared/toast";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { queryFailed } from "@shared/ui/QueryState";
import type { BoardHeader, Card } from "@shared/types";
import { hasTimestamp } from "../../data";
import { Composer } from "../stream/Composer";
import { Stream, type StreamHandlers } from "../stream/Stream";
import type { BoardActions } from "./boardActions";
import { SelectBar } from "./SelectBar";
import { readOnlyReason } from "./text";
import type { BoardPage } from "./useBoardPage";
import { presenceByCard } from "./usePresence";

export interface StreamPaneProps {
  page: BoardPage;
  actions: BoardActions;
  b: BoardHeader;
  meId: string;
}

/** The stream's card handlers: tag a chip, ask Gold, reply, tombstone evidence, a query's search details. */
function streamHandlers(page: BoardPage): StreamHandlers {
  return {
    onChip: page.tagging.tagChip,
    onAskGold: (card) => page.setModal({ t: "gold", cardId: card.id }),
    onReply: (card) => {
      page.setReplyTo(card);
      page.composer.current?.focus();
    },
    onTombstone: (card) => page.setModal({ t: "tombstone", card }),
    onSearch: (card) => page.setModal({ t: "search", card }),
  };
}

function StreamOrState({ page, meId }: { page: BoardPage; meId: string }): ReactElement {
  const cards = page.cards;
  // a failed refetch keeps the cards it has
  if (queryFailed(cards))
    return <LoadError error={cards.error} onRetry={() => void cards.refetch()} title="Could not load the cards" />;
  if (cards.isLoading) return <Loading />;
  return (
    <Stream
      cards={page.cardList}
      selectedId={page.cursor.selected}
      setSelectedId={page.cursor.select}
      focused={page.cursor.focused}
      draftCardId={page.draftCardId}
      presence={presenceByCard(page.presence)}
      meId={meId}
      handlers={streamHandlers(page)}
      onFindings={() => page.setModal({ t: "findings" })}
    />
  );
}

export function StreamPane({ page, actions, b, meId }: StreamPaneProps): ReactElement {
  const sel = page.selection.sel;
  const onExcerpt = (card: Card): void => {
    if (hasTimestamp(card.body) && page.can.edit)
      toast("Timestamps found: Make events on the card (M) turns lines into events");
    page.cursor.select(card.id);
  };
  return (
    <section className="stream-pane" aria-label="Stream" ref={page.streamRef}>
      <StreamOrState page={page} meId={meId} />
      {sel.events.length + sel.cards.length > 0 && (
        <SelectBar
          sel={sel}
          draftKey={page.draft?.key ?? null}
          canReport={b.permissions.can_report_ttp}
          onAddToDraft={actions.addSelectionToDraft}
          onReport={actions.reportAsTtp}
          onClear={page.selection.clear}
        />
      )}
      <Composer
        ref={page.composer}
        invId={page.invId}
        disabled={!b.permissions.can_post}
        disabledReason={readOnlyReason(b)}
        replyTo={page.replyTo}
        onClearReply={() => page.setReplyTo(null)}
        onDraftCard={page.setDraftCardId}
        onChanged={page.changed}
        coachPaused={b.coach.paused}
        onExcerpt={onExcerpt}
        onFindings={page.can.edit ? () => page.setModal({ t: "findings" }) : undefined}
        onCheck={page.can.teamPost ? () => page.setModal({ t: "check" }) : undefined}
      />
    </section>
  );
}
