// The Summary tab's hypotheses: the current one first, then how the read evolved.
import type { ReactElement } from "react";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { Lightbulb, Pencil } from "lucide-react";
import { api } from "@shared/api";
import { Button } from "@shared/ui/Button";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { queryFailed } from "@shared/ui/QueryState";
import { Section } from "@shared/ui/Section";
import { Term } from "@shared/ui/Term";
import { fmtTime } from "@shared/format";
import { useBoardCtx } from "../ctx";

interface Hypothesis {
  id: string;
  text: string;
  tactic: string | null;
  attack_id: string | null;
  author: string | null;
  created_at: string;
}

/** No hypothesis yet: ask for one, and offer Set your hypothesis to the team. */
function NoHypothesis({ onHypothesis }: { onHypothesis?: () => void }): ReactElement {
  return (
    <div className="hyp-empty">
      <p className="rsec-prompt">
        What do you think is happening? Write down your best guess, then test it against what you find.
      </p>
      {onHypothesis && (
        <Button size="sm" icon={<Lightbulb size={13} />} onClick={onHypothesis} kbd="H">
          Set your hypothesis
        </Button>
      )}
    </div>
  );
}

interface HypothesisListProps {
  q: UseQueryResult<Hypothesis[]>;
  list: Hypothesis[];
  /** Record one; undefined for someone who can't. */
  onHypothesis?: () => void;
}

function HypothesisList({ q, list, onHypothesis }: HypothesisListProps): ReactElement {
  if (queryFailed(q))
    return <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load the hypotheses" />;
  if (q.isLoading) return <Loading />;
  if (!list.length) return <NoHypothesis onHypothesis={onHypothesis} />;
  return (
    <ol className="hyp-list">
      {list.map((h, i) => (
        <li key={h.id} className={i === 0 ? "current" : ""}>
          <span>{h.text}</span> <span className="faint tiny">{fmtTime(h.created_at)}</span>
        </li>
      ))}
    </ol>
  );
}

export interface HypothesisSectionProps {
  /** Record a new hypothesis. */
  onHypothesis: () => void;
}

export function HypothesisSection({ onHypothesis }: HypothesisSectionProps): ReactElement {
  const b = useBoardCtx();
  const hyps = useQuery({
    queryKey: ["board", b.invId, "hypotheses"],
    queryFn: () => api.get<Hypothesis[]>(`/investigations/${b.invId}/hypotheses`),
  });
  const list = [...(hyps.data ?? [])].reverse();
  const canWrite = b.perms.team && b.perms.can_post;
  return (
    <Section
      title={<Term id="hypothesis">Hypothesis</Term>}
      count={list.length}
      actions={
        canWrite && (
          <Button size="sm" variant="ghost" icon={<Pencil size={13} />} onClick={onHypothesis}>
            Change
          </Button>
        )
      }
    >
      <HypothesisList q={hyps} list={list} onHypothesis={canWrite ? onHypothesis : undefined} />
    </Section>
  );
}
