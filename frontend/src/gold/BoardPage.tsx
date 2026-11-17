import { useState, type ReactElement } from "react";
import { useParams } from "react-router-dom";
import { ArrowLeft, Eye } from "lucide-react";
import type { UseQueryResult } from "@tanstack/react-query";
import { useLabels } from "@shared/auth";
import { CardView } from "@shared/board/CardView";
import { EventSummary } from "@shared/board/EventSummary";
import { ago } from "@shared/format";
import { useLiveInvalidate } from "@shared/live";
import type { BoardHeader, Card, TimelineEvent } from "@shared/types";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { Seg } from "@shared/ui/Seg";
import { StatusPill } from "@shared/ui/StatusPill";
import { TextWithheld } from "./TextWithheld";
import { WhyGoldSees } from "./WhyGoldSees";
import {
  type BoardMaps,
  eventOf,
  isNotFound,
  replyTargetOf,
  useBoard,
  useBoardMaps,
  useCards,
  useEvents,
  useOpenItems,
} from "./data";

type View = "stream" | "timeline";

/** A read-only investigation for Gold: the stream and the timeline, while Gold has an open
 * question or task on it. Gold does not see TTP reports. */
export function BoardPage(): ReactElement {
  const { id } = useParams();
  // keyed by the board, so the view chosen on one board never carries over to another
  return <BoardView key={id} id={id} />;
}

function BoardView({ id }: { id: string | undefined }): ReactElement {
  const [view, setView] = useState<View>("stream");
  const board = useBoard(id);
  const cards = useCards(id);
  const events = useEvents(id);
  const open = useOpenItems(id);
  useLiveInvalidate(id ? [`inv:${id}`] : [], [["gold", "board", id]]);
  const maps = useBoardMaps(cards.data, events.data);

  if (board.isLoading) return <Loading />;
  // a failed refetch keeps the board on screen; a refusal (nothing keeps it readable any more) does not
  if (!board.data || isNotFound(board.error))
    return <BoardUnreadable error={board.error} onRetry={() => board.refetch()} />;

  return (
    <div className="page gd-page gd-board">
      <BackLink />
      <BoardHead header={board.data} />
      <WhyGoldSees assistance={open.assistance} tasks={open.tasks} />
      <ViewSwitch view={view} onChange={setView} cards={cards.data} events={events.data} />
      {view === "stream" ? <BoardStream cards={cards} maps={maps} /> : <BoardTimeline events={events} />}
    </div>
  );
}

/** Stream or timeline, each with its count once loaded. */
function ViewSwitch({
  view,
  onChange,
  cards,
  events,
}: {
  view: View;
  onChange: (view: View) => void;
  cards: Card[] | undefined;
  events: TimelineEvent[] | undefined;
}): ReactElement {
  return (
    <Seg<View>
      value={view}
      onChange={onChange}
      options={[
        { value: "stream", label: `Stream (${cards?.length ?? "…"})` },
        { value: "timeline", label: `Timeline (${events?.length ?? "…"})` },
      ]}
    />
  );
}

function BackLink(): ReactElement {
  return (
    <button
      type="button"
      className="gd-back"
      onClick={() => (window.history.length > 1 ? window.history.back() : (window.location.href = "/gold/"))}
    >
      <ArrowLeft size={15} /> Back
    </button>
  );
}

/** The board did not load: a load error, or (when refused) why Gold cannot read it. */
function BoardUnreadable({ error, onRetry }: { error: Error | null; onRetry: () => void }): ReactElement {
  const labels = useLabels();
  return (
    <div className="page gd-page">
      <BackLink />
      {error && !isNotFound(error) ? (
        <LoadError error={error} title="Could not load this investigation" onRetry={onRetry} />
      ) : (
        <Empty icon={<Eye size={28} />} title="This investigation is not readable">
          {labels.gold || "Gold"} can read an investigation while it has an open question or task for you.
        </Empty>
      )}
    </div>
  );
}

function BoardHead({ header }: { header: BoardHeader }): ReactElement {
  const inv = header.investigation;
  return (
    <header className="gd-board-head">
      <div className="row-wrap">
        <StatusPill status={inv.status} />
        <span className="muted small">
          {header.workspace?.name} · #{inv.number} · opened {ago(inv.opened_at)} · last activity{" "}
          {ago(inv.last_activity_at)}
        </span>
        <span className="badge badge-outline">read only</span>
      </div>
      <h1>{inv.title}</h1>
      {header.hypothesis && <div className="muted">Current read: {header.hypothesis.text}</div>}
      {inv.summary && <p className="gd-summary">{inv.summary}</p>}
    </header>
  );
}

function BoardStream({ cards, maps }: { cards: UseQueryResult<Card[]>; maps: BoardMaps }): ReactElement {
  const labels = useLabels();
  if (cards.isLoading) return <Loading />;
  if (cards.error && !cards.data)
    return <LoadError error={cards.error} title="Could not load the cards" onRetry={() => cards.refetch()} />;
  const list = cards.data ?? [];
  return (
    <div className="gd-stream">
      {list.length === 0 && <Empty title="No cards yet" />}
      {list.map((c) => (
        <CardView
          key={c.id}
          card={c}
          labels={labels}
          event={eventOf(c, maps)}
          chipsDisabled
          replyTo={replyTargetOf(c, maps)}
          footer={c.text_withheld ? <TextWithheld /> : undefined}
        />
      ))}
    </div>
  );
}

function BoardTimeline({ events }: { events: UseQueryResult<TimelineEvent[]> }): ReactElement {
  if (events.isLoading) return <Loading />;
  if (events.error && !events.data)
    return <LoadError error={events.error} title="Could not load the timeline" onRetry={() => events.refetch()} />;
  const evs = events.data ?? [];
  if (evs.length === 0) return <Empty title="No timeline events yet" />;
  return (
    <ol className="gd-timeline">
      {evs.map((e) => (
        <li key={e.id} className="panel">
          <EventSummary ev={e} />
        </li>
      ))}
    </ol>
  );
}
