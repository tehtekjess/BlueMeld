import { useState, type ReactElement } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { useLabels } from "@shared/auth";
import { fmtTime } from "@shared/format";
import { useLiveInvalidate } from "@shared/live";
import type { AssistanceRequest } from "@shared/types";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import type { QueryLike } from "@shared/ui/QueryState";
import { AssistStatusBadge } from "./AssistStatusBadge";
import { RestOfBoard } from "./RestOfBoard";
import { ThreadComposer } from "./ThreadComposer";
import { ThreadConversation } from "./ThreadConversation";
import { isRefused, useAssistance, useBoardMaps, useCards, useEvents } from "./data";

/** The question with this ID, its board's cards and events (kept live), and why it may be missing. */
function useThread(id: string | undefined) {
  const { data: list, isLoading, error, refetch } = useAssistance();
  const a = (list ?? []).find((x) => x.id === id);
  const invId = a?.investigation?.id;
  const cards = useCards(invId);
  const events = useEvents(invId);
  useLiveInvalidate(invId ? [`inv:${invId}`] : [], [["gold", "board", invId]]);
  const maps = useBoardMaps(cards.data, events.data);
  // a refusal (403 for executors without the Gold role, 404) reads as not found; anything else is a load error
  const loadError = error && !list && !isRefused(error) ? error : null;
  const boardShown = !!invId && isReadable(cards);
  return { a, isLoading, loadError, refetch, board: invId ? { cards, events } : null, boardShown, maps };
}

/** Whether the board's cards can be shown: not when the board was refused, nor when they failed before loading. */
function isReadable(cards: QueryLike<unknown>): boolean {
  return !isRefused(cards.error) && (cards.data !== undefined || !cards.isError);
}

/** One question's thread: the question card, its context and replies, a reply box, and the rest of the board. */
export function ThreadPage(): ReactElement {
  const { id } = useParams();
  // keyed by the question, so a reply being written to one question never carries over to another
  return <ThreadView key={id} id={id} />;
}

function ThreadView({ id }: { id: string | undefined }): ReactElement {
  const { a, isLoading, loadError, refetch, board, boardShown, maps } = useThread(id);
  const [showBoard, setShowBoard] = useState(false);

  if (isLoading) return <Loading />;
  if (!a) return <ThreadMissing error={loadError} onRetry={refetch} />;

  return (
    <div className="page gd-page gd-thread">
      <BackToAssistance />
      <ThreadHead a={a} />
      <ThreadConversation questionId={a.card_id} board={board} maps={maps} />
      {a.status !== "resolved" ? <ThreadComposer assistanceId={a.id} /> : <ResolvedNote a={a} />}
      {boardShown && (
        <RestOfBoard
          cards={board?.cards.data ?? []}
          maps={maps}
          selectedId={a.card_id}
          open={showBoard}
          onToggle={() => setShowBoard((x) => !x)}
        />
      )}
    </div>
  );
}

function ResolvedNote({ a }: { a: AssistanceRequest }): ReactElement {
  const labels = useLabels();
  return (
    <div className="callout callout-ok small">
      Resolved by {a.resolved_by_name || labels.gold || "Gold"} {fmtTime(a.resolved_at)}.
    </div>
  );
}

function BackToAssistance(): ReactElement {
  return (
    <Link to="/" className="gd-back">
      <ArrowLeft size={15} /> Assistance
    </Link>
  );
}

/** The question is not in the list: a load error when the list failed, otherwise "not found". */
function ThreadMissing({ error, onRetry }: { error: Error | null; onRetry: () => unknown }): ReactElement {
  return (
    <div className="page gd-page">
      <BackToAssistance />
      {error ? (
        <LoadError error={error} title="Could not load this question" onRetry={() => onRetry()} />
      ) : (
        <Empty title="Question not found" />
      )}
    </div>
  );
}

function ThreadHead({ a }: { a: AssistanceRequest }): ReactElement {
  return (
    <header className="gd-thread-head">
      <div className="row-wrap">
        {a.platform && <span className="badge badge-gold">{a.platform}</span>}
        <AssistStatusBadge status={a.status} />
        <span className="muted small">
          asked by {a.requested_by_name} {fmtTime(a.created_at)}
        </span>
      </div>
      <h1 className="gd-thread-title">{a.question}</h1>
      {a.investigation && (
        <Link to={`/b/${a.investigation.id}`} className="gd-boardlink">
          <ExternalLink size={14} /> {a.workspace_name} · #{a.investigation.number} {a.investigation.title}
        </Link>
      )}
    </header>
  );
}
