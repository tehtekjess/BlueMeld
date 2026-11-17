// Peek: the overlap with an adjacent board, without leaving this one.
import { useEffect, useRef, type ReactElement } from "react";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { Eye, Waypoints, X } from "lucide-react";
import { api, isNotFound } from "@shared/api";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { queryFailed } from "@shared/ui/QueryState";
import type { Peek } from "@shared/types";
import { useBoardCtx, type OtherBoard } from "../ctx";
import { PeekOverlap } from "./PeekOverlap";

function otherOf(p: Peek | undefined): OtherBoard | null {
  return p ? { id: p.investigation.id, number: p.investigation.number, title: p.investigation.title } : null;
}

function PeekHead({ p, onClose }: { p: Peek | undefined; onClose: () => void }): ReactElement {
  const b = useBoardCtx();
  const other = otherOf(p);
  return (
    <header className="drawer-head">
      <Eye size={15} className="muted" />
      {p ? (
        <b className="ellipsis">
          #{p.investigation.number} {p.investigation.title}
        </b>
      ) : (
        <span className="muted">Peek</span>
      )}
      <span className="spacer" />
      {other && (
        <Button
          size="sm"
          icon={<Waypoints size={13} />}
          onClick={() => {
            onClose();
            b.adjacency.hop(other);
          }}
        >
          Hop
        </Button>
      )}
      <Button size="sm" variant="ghost" icon={<X size={16} />} onClick={onClose} aria-label="Close" />
    </header>
  );
}

function PeekBody({ q, onClose }: { q: UseQueryResult<Peek>; onClose: () => void }): ReactElement {
  if (q.isLoading) return <Loading />;
  // a board that is gone (merged away, deleted) is "not available", not a load error; any other failed
  // refetch keeps the overlap on screen
  const gone = isNotFound(q.error);
  if (queryFailed(q) && !gone)
    return <LoadError error={q.error} onRetry={() => q.refetch()} title="Could not load that board" />;
  const other = otherOf(q.data);
  if (gone || !q.data || !other) return <Empty title="Not available">That board may have been merged or closed.</Empty>;
  return <PeekOverlap p={q.data} other={other} onClose={onClose} />;
}

export interface PeekDrawerProps {
  otherId: string;
  /** Over the TTP report drawer: offset so both show. */
  stacked: boolean;
  onClose: () => void;
}

/** The overlap with another board, without leaving this one. */
export function PeekDrawer({ otherId, stacked, onClose }: PeekDrawerProps): ReactElement {
  const b = useBoardCtx();
  const ref = useRef<HTMLElement | null>(null);
  useEffect(() => ref.current?.focus({ preventScroll: true }), [otherId]);
  const q = useQuery({
    queryKey: ["board", b.invId, "peek", otherId],
    queryFn: () => api.get<Peek>(`/investigations/${b.invId}/adjacent/${otherId}/peek`),
  });
  return (
    <aside
      className={`drawer peek-drawer${stacked ? " stacked" : ""}`}
      tabIndex={-1}
      ref={ref}
      role="dialog"
      aria-label="Peek at an adjacent board"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <PeekHead p={q.data} onClose={onClose} />
      <div className="drawer-body">
        <PeekBody q={q} onClose={onClose} />
      </div>
    </aside>
  );
}
