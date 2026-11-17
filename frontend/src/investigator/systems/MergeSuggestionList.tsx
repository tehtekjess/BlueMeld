// "Find duplicates": systems that look like one machine, each pair with a Merge button.
import { useState, type ReactElement } from "react";
import { GitMerge } from "lucide-react";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { queryFailed } from "@shared/ui/QueryState";
import type { MergeSuggestion } from "@shared/types";
import { useMergeSuggestions } from "../data";
import { MergeDialog } from "./MergeDialog";

export interface MergeSuggestionListProps {
  wsId: string;
  /** Open a system's panel. */
  onOpen?: (id: string) => void;
  /** Tighter rows, for a panel above a table. */
  compact?: boolean;
}

/** "Find duplicates": pairs of systems that look like one machine, never merged automatically. */
export function MergeSuggestionList({ wsId, onOpen, compact }: MergeSuggestionListProps): ReactElement {
  const q = useMergeSuggestions(wsId);
  const [merging, setMerging] = useState<MergeSuggestion | null>(null);
  if (q.isLoading) return <Loading label="Looking for duplicates…" />;
  if (queryFailed(q))
    return <LoadError error={q.error} onRetry={() => q.refetch()} title="Could not look for duplicates" />;
  if (!q.data?.length)
    return (
      <Empty title="No likely duplicates">
        Systems that share a name, resolve to one another, or appear together on a log line show up here.
      </Empty>
    );
  return (
    <>
      <ul className={`merge-sugg${compact ? " compact" : ""}`}>
        {q.data.map((m) => (
          <SuggestionItem key={m.systems.map((s) => s.id).join("|")} m={m} onOpen={onOpen} onMerge={setMerging} />
        ))}
      </ul>
      {merging && <MergeDialog wsId={wsId} systems={merging.systems} onClose={() => setMerging(null)} />}
    </>
  );
}

function SuggestionItem({
  m,
  onOpen,
  onMerge,
}: {
  m: MergeSuggestion;
  onOpen?: (id: string) => void;
  onMerge: (m: MergeSuggestion) => void;
}): ReactElement {
  return (
    <li>
      <div className="row-wrap" style={{ gap: 6 }}>
        {m.systems.map((s, i) => (
          <span key={s.id} className="row" style={{ gap: 6 }}>
            {i > 0 && <span className="faint">and</span>}
            <button
              type="button"
              className={`node-pill band-${s.band} clickable`}
              onClick={() => onOpen?.(s.id)}
              title={`Open ${s.label}`}
            >
              {s.label}
            </button>
          </span>
        ))}
        <span className="spacer" />
        <Button size="sm" icon={<GitMerge size={13} />} onClick={() => onMerge(m)}>
          Merge…
        </Button>
      </div>
      <ul className="small muted merge-reasons">
        {m.reasons.map((r) => (
          <li key={r}>{r}</li>
        ))}
      </ul>
    </li>
  );
}
