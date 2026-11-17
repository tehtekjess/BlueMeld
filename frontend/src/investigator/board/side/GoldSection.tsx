// The Summary tab's questions to Gold (the tool specialists), with their status.
import type { ReactElement } from "react";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { LifeBuoy } from "lucide-react";
import { api } from "@shared/api";
import { Button } from "@shared/ui/Button";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { queryFailed } from "@shared/ui/QueryState";
import { Section } from "@shared/ui/Section";
import { Term } from "@shared/ui/Term";
import { fmtTime } from "@shared/format";
import type { AssistanceRequest } from "@shared/types";
import { useBoardCtx } from "../ctx";

/** The status badge's colour; open questions are "badge-warn". */
const STATUS_BADGE: Readonly<Record<string, string>> = { resolved: "badge-ok", answered: "badge-info" };

function Questions({ q, gold }: { q: UseQueryResult<AssistanceRequest[]>; gold: string }): ReactElement {
  const list = q.data ?? [];
  if (queryFailed(q))
    return (
      <LoadError error={q.error} onRetry={() => void q.refetch()} title={`Could not load the questions to ${gold}`} />
    );
  if (q.isLoading) return <Loading />;
  if (!list.length) return <p className="rsec-prompt">Tool specialists answer platform questions in the stream (G).</p>;
  return (
    <ul className="plain-list compact">
      {list.map((a) => (
        <li key={a.id}>
          <div className="row" style={{ gap: 6 }}>
            <span className={`badge ${STATUS_BADGE[a.status] ?? "badge-warn"}`}>{a.status}</span>
            <span className="badge badge-outline">{a.platform}</span>
            <span className="faint tiny">{fmtTime(a.created_at)}</span>
          </div>
          <div className="small">{a.question}</div>
        </li>
      ))}
    </ul>
  );
}

export interface GoldSectionProps {
  /** Ask Gold a question. */
  onGold: () => void;
}

/** Shown to the team and the Intel cell only. */
export function GoldSection({ onGold }: GoldSectionProps): ReactElement {
  const b = useBoardCtx();
  const gold = b.labels.gold || "Gold";
  const assist = useQuery({
    queryKey: ["board", b.invId, "assistance"],
    queryFn: () => api.get<AssistanceRequest[]>(`/investigations/${b.invId}/assistance-requests`),
    enabled: b.perms.team || b.perms.intel,
  });
  return (
    <Section
      title={<Term id="gold">{`Questions to ${gold}`}</Term>}
      count={(assist.data ?? []).length}
      actions={
        b.perms.team &&
        b.perms.can_post && (
          <Button size="sm" variant="ghost" icon={<LifeBuoy size={13} />} onClick={onGold}>
            Ask
          </Button>
        )
      }
    >
      <Questions q={assist} gold={gold} />
    </Section>
  );
}
