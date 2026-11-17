// Adjacent investigations: boards in this workspace that share a system or an observable with
// this one. Hop (go there, Alt+← comes back), Peek (see only the overlap), Link, Consolidate.
import type { ReactElement } from "react";
import { Eye, GitMerge, Link2, Waypoints } from "lucide-react";
import { useLabels } from "@shared/auth";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { Modal } from "@shared/ui/Modal";
import { queryFailed } from "@shared/ui/QueryState";
import type { Adjacent } from "@shared/types";
import { useAdjacent } from "../../data";
import { useSystemPanel } from "../../systems/context";
import { useBoardCtx } from "../ctx";
import { SharedValues } from "./SharedValues";

/** Close the list, then do `fn`. */
type Act = (fn: () => void) => () => void;

function AdjacentActions({ a, act }: { a: Adjacent; act: Act }): ReactElement {
  const b = useBoardCtx();
  const other = { id: a.investigation.id, number: a.investigation.number, title: a.investigation.title };
  return (
    <div className="row wrap" style={{ gap: 6 }}>
      <Button
        size="sm"
        icon={<Waypoints size={13} />}
        onClick={act(() => b.adjacency.hop(other))}
        title="Go there; Alt+← comes back"
      >
        Hop
      </Button>
      <Button size="sm" icon={<Eye size={13} />} onClick={act(() => b.adjacency.peek(other.id))}>
        Peek
      </Button>
      {b.perms.can_link && (
        <Button
          size="sm"
          icon={<Link2 size={13} />}
          disabled={!!a.linked}
          onClick={act(() => void b.adjacency.link(other.id))}
        >
          Link
        </Button>
      )}
      {b.perms.can_merge && (
        <Button size="sm" icon={<GitMerge size={13} />} onClick={act(() => b.adjacency.consolidate(other))}>
          Consolidate…
        </Button>
      )}
    </div>
  );
}

function AdjacentItem({ a, act }: { a: Adjacent; act: Act }): ReactElement {
  const systemPanel = useSystemPanel();
  return (
    <li>
      <div className="row" style={{ gap: 8 }}>
        <span className="mono muted">#{a.investigation.number}</span>
        <b className="grow ellipsis">{a.investigation.title}</b>
        {a.investigation.status && <span className="badge badge-outline">{a.investigation.status}</span>}
        {a.linked && <span className="badge badge-accent">linked: {a.linked.replace(/_/g, " ")}</span>}
        <span className="badge" title="Overlap score">
          {a.score}
        </span>
      </div>
      <SharedValues overlap={a} onSystem={(id) => act(() => systemPanel.open(id))()} />
      <AdjacentActions a={a} act={act} />
    </li>
  );
}

function AdjacentBody({ act }: { act: Act }): ReactElement {
  const b = useBoardCtx();
  const q = useAdjacent(b.invId);
  if (queryFailed(q))
    return <LoadError error={q.error} onRetry={() => q.refetch()} title="Could not load the adjacent boards" />;
  if (q.isLoading) return <Loading />;
  if (!q.data?.length)
    return <Empty title="Nothing adjacent">No other open board shares a system or an observable with this one.</Empty>;
  return (
    <ul className="adj-list">
      {q.data.map((a) => (
        <AdjacentItem key={a.investigation.id} a={a} act={act} />
      ))}
    </ul>
  );
}

/** The boards adjacent to this one, closest first, with Hop, Peek, Link and Consolidate. */
export function AdjacentList({ onClose }: { onClose: () => void }): ReactElement {
  const b = useBoardCtx();
  const q = useAdjacent(b.invId);
  const investigations = (useLabels().investigations || "investigations").toLowerCase();
  const act: Act = (fn) => () => {
    onClose();
    fn();
  };
  return (
    <Modal title={`Adjacent ${investigations}${q.data ? ` (${q.data.length})` : ""}`} onClose={onClose} wide>
      <div className="muted small">
        Boards in this workspace that share a system or a meaningful observable with this one, closest first. Common
        values (marked by a lead) do not count.
      </div>
      <AdjacentBody act={act} />
    </Modal>
  );
}
