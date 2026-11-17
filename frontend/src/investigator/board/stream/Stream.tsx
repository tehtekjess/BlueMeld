// The stream: the board's cards, oldest first, in a virtualized list that follows new cards.
import { useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import { useVirtualizer, type Virtualizer } from "@tanstack/react-virtual";
import { ClipboardPaste } from "lucide-react";
import type { Card, Chip } from "@shared/types";
import { Button } from "@shared/ui/Button";
import { Term } from "@shared/ui/Term";
import { useSubmit } from "@shared/ui/useSubmit";
import { useObservables } from "../../data";
import { useSystemPanel } from "../../systems/context";
import { canEdit, useBoardCtx } from "../ctx";
import type { CardActionEnv } from "./cardActions";
import { PinnedCards } from "./PinnedCards";
import { runCardAction } from "./runCardAction";
import { StreamItem, type Viewer } from "./StreamItem";
import { useScrollToSelected, useStickToBottom } from "./useStreamScroll";
import { useStreamLookups, type StreamLookups } from "./useStreamLookups";

/** A card's height before it is measured. */
const ROW_ESTIMATE_PX = 110;
/** Cards rendered beyond the visible ones, each way. */
const OVERSCAN_ROWS = 8;

export interface StreamHandlers {
  onChip: (card: Card, chip: Chip, anchor: HTMLElement) => void;
  onAskGold: (card: Card) => void;
  onReply: (card: Card) => void;
  onTombstone: (card: Card) => void;
  /** A query card's search details. */
  onSearch: (card: Card) => void;
}

export interface StreamProps {
  cards: Card[];
  selectedId: string | null;
  setSelectedId: (id: string | null) => void;
  /** How many times a card has been focused (`CardCursor.focused`): each scrolls to the selected card again. */
  focused?: number;
  /** The card being written in the composer: not shown until it is done. */
  draftCardId: string | null;
  /** Who is editing each card, by card id. */
  presence: ReadonlyMap<string, readonly Viewer[]>;
  handlers: StreamHandlers;
  meId: string;
  /** Add findings, offered on the empty board to whoever can edit it. */
  onFindings: () => void;
}

/** The empty board: what it is for, three steps to fill it, and Add findings for the team. */
function StreamEmpty({ onFindings }: { onFindings?: () => void }): ReactElement {
  return (
    <div className="stream-empty">
      <p>
        <b>This is the board.</b> Everything the team finds lands here as a card, oldest first.
      </p>
      <ol className="stream-guide">
        <li>
          <b className="stream-guide-step">Add what you found.</b> Paste what a search or a tool showed you into Add
          findings, or drop a screenshot below. It is kept as <Term id="evidence">evidence</Term>, exactly as it
          arrived.
        </li>
        <li>
          <b className="stream-guide-step">Tag the values.</b> Click a value BlueMeld spotted, or select text and press{" "}
          <span className="kbd">I</span>, to tag it as an <Term id="observable">observable</Term>.
        </li>
        <li>
          <b className="stream-guide-step">Build the timeline.</b> Timestamps become <Term id="event">events</Term>;
          report each technique you see as a <Term id="ttp_report">TTP report</Term>.
        </li>
      </ol>
      {onFindings && (
        <Button variant="primary" icon={<ClipboardPaste size={15} />} onClick={onFindings}>
          Add findings
        </Button>
      )}
    </div>
  );
}

interface RowsProps {
  virt: Virtualizer<HTMLDivElement, Element>;
  rest: readonly Card[];
  item: (card: Card) => ReactElement;
}

/** The virtualized rows: only the cards near the viewport are in the DOM. */
function Rows({ virt, rest, item }: RowsProps): ReactElement {
  return (
    <div style={{ height: virt.getTotalSize(), position: "relative" }}>
      {virt.getVirtualItems().map((vi) => {
        const card = rest[vi.index];
        return (
          <div
            key={vi.key}
            data-index={vi.index}
            ref={virt.measureElement}
            className="stream-row"
            style={{ position: "absolute", top: 0, left: 0, width: "100%", transform: `translateY(${vi.start}px)` }}
          >
            {card && item(card)}
          </div>
        );
      })}
    </div>
  );
}

/** How to tag a value, under each card's untagged chips while the board has no observable yet, for whoever can
 * tag: the first tag teaches it, and the hint goes. */
function useChipHint(edit: boolean): ReactNode {
  const b = useBoardCtx();
  const observables = useObservables(b.invId);
  if (!edit || observables.data?.length !== 0) return null;
  return (
    <>
      Click a value to tag it as an <Term id="observable">observable</Term>.
    </>
  );
}

/** What the card buttons need, over the stream's state and the board context. */
function useCardActionEnv(
  { handlers, meId, lookups }: Pick<StreamProps, "handlers" | "meId"> & { lookups: StreamLookups },
  setEditing: (id: string | null) => void,
): CardActionEnv {
  const b = useBoardCtx();
  const systemPanel = useSystemPanel();
  // one card action at a time, each held until the board has reloaded: a second click repeats nothing
  const { submit: act, busy } = useSubmit((fn: () => Promise<unknown>) => fn());
  return {
    b,
    edit: canEdit(b),
    meId,
    picked: new Set(b.selection.cards),
    systems: lookups.systems,
    openSystem: systemPanel.open,
    onAskGold: handlers.onAskGold,
    onReply: handlers.onReply,
    onTombstone: handlers.onTombstone,
    onSearch: handlers.onSearch,
    onEdit: setEditing,
    busy,
    act: (fn) => void act(fn),
    run: (fn, done) => void act(() => runCardAction(b.changed, fn, done)),
  };
}

export function Stream(props: StreamProps): ReactElement {
  const { cards, selectedId, setSelectedId, draftCardId, presence, handlers, meId } = props;
  const b = useBoardCtx();
  const parentRef = useRef<HTMLDivElement | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const lookups = useStreamLookups({ wsId: b.wsId, invId: b.invId, cards });
  const env = useCardActionEnv({ handlers, meId, lookups }, setEditing);
  const chipHint = useChipHint(env.edit);
  const visible = useMemo(() => {
    const rest = cards.filter((c) => c.id !== draftCardId);
    return { pinned: rest.filter((c) => c.pinned), rest };
  }, [cards, draftCardId]);
  const virt = useVirtualizer({
    count: visible.rest.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => ROW_ESTIMATE_PX,
    overscan: OVERSCAN_ROWS,
    getItemKey: (i) => visible.rest[i]?.id ?? i,
    // Measure the rows a frame after they are seen to resize, not in the ResizeObserver's own callback: a measurement
    // there moves the rows below, which resize in the same pass, and WebKit then reported "ResizeObserver loop
    // completed with undelivered notifications" as a page error (once, in the crawl of a busy board).
    useAnimationFrameWithResizeObserver: true,
  });
  const onScroll = useStickToBottom(parentRef, visible.rest.length);
  useScrollToSelected(virt, visible.rest, selectedId, props.focused);

  const item = (c: Card): ReactElement => (
    <StreamItem
      key={c.id}
      card={c}
      env={env}
      lookups={lookups}
      selected={selectedId === c.id}
      others={presence.get(c.id)?.filter((p) => p.user_id !== meId) ?? []}
      editing={editing === c.id}
      onEditDone={() => {
        setEditing(null);
        void b.changed();
      }}
      onSelect={setSelectedId}
      onChip={handlers.onChip}
      chipHint={chipHint}
    />
  );
  return (
    <div className="stream">
      <PinnedCards cards={visible.pinned} onPick={setSelectedId} />
      <div className="stream-scroll" ref={parentRef} onScroll={onScroll}>
        {visible.rest.length === 0 ? (
          <StreamEmpty onFindings={env.edit ? props.onFindings : undefined} />
        ) : (
          <Rows virt={virt} rest={visible.rest} item={item} />
        )}
      </div>
    </div>
  );
}
