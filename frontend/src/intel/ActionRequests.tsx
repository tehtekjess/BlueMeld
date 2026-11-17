import { useState, type ReactElement } from "react";
import { useSearchParams } from "react-router-dom";
import { useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { ShieldAlert } from "lucide-react";
import { useLabels, useMe } from "@shared/auth";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { queryFailed } from "@shared/ui/QueryState";
import { Loading } from "@shared/ui/Loading";
import { Tabs } from "@shared/ui/Tabs";
import type { ActionRequest } from "@shared/types";
import { ArCard } from "./actions/ArCard";
import { ApproveNowDialog } from "./actions/ApproveNowDialog";
import { DecisionModal, type Decision, type DecisionKind } from "./actions/DecisionModal";
import { PageHead } from "./common/PageHead";
import { useActionRequests } from "./data";
import { ik } from "./keys";

const TABS = ["raised", "endorsed", "all"] as const;
type ATab = (typeof TABS)[number];

/** Action requests from the teams: endorse, return or decline the raised ones, and follow the rest. */
export function ActionRequests(): ReactElement {
  const labels = useLabels();
  const qc = useQueryClient();
  // the tab is in the URL (?tab=endorsed|all) so links such as the Overview tiles open the right one
  const [params, setParams] = useSearchParams();
  const tab: ATab = TABS.find((t) => t === params.get("tab")) ?? "raised";
  const setTab = (t: ATab) => setParams(t === "raised" ? {} : { tab: t }, { replace: true });
  const q = useActionRequests(tab);
  const raisedCount = useActionRequests("raised");
  const [decision, setDecision] = useState<Decision | null>(null);
  const [approving, setApproving] = useState<ActionRequest | null>(null);
  const me = useMe();
  // the Intel lead approves an urgent request before endorsing it, when the organization allows it (SPEC 2.9)
  const leadApproves = me.org_roles.includes("intel_lead") && me.org.intel_lead_approves_urgent;
  const refresh = (): void => void qc.invalidateQueries({ queryKey: ik.all });
  return (
    <div className="page">
      <PageHead
        title="Action requests"
        sub={`The fast lane: endorse, return for more evidence, or decline. Endorsed requests go to ${labels.management} for approval, then to the executor group.`}
      />
      <div style={{ marginBottom: 12 }}>
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { value: "raised", label: "Awaiting endorsement", count: raisedCount.data?.length },
            { value: "endorsed", label: `With ${labels.management}` },
            { value: "all", label: "All" },
          ]}
        />
      </div>
      <ArList
        q={q}
        tab={tab}
        onDecide={(ar, kind) => setDecision({ ar, kind })}
        onApproveNow={leadApproves ? setApproving : undefined}
      />
      {decision && <DecisionModal d={decision} onClose={() => setDecision(null)} onDone={refresh} />}
      {approving && (
        <ApproveNowDialog
          ar={[...(q.data ?? []), ...(raisedCount.data ?? [])].find((x) => x.id === approving.id) ?? approving}
          onClose={() => setApproving(null)}
          onDone={refresh}
        />
      )}
    </div>
  );
}

interface ArListProps {
  q: UseQueryResult<ActionRequest[]>;
  tab: ATab;
  onDecide: (ar: ActionRequest, kind: DecisionKind) => void;
  /** Approve an urgent request now (the Intel lead, when allowed); absent, nobody here may. */
  onApproveNow?: (ar: ActionRequest) => void;
}

function ArList({ q, tab, onDecide, onApproveNow }: ArListProps): ReactElement {
  if (queryFailed(q))
    return <LoadError error={q.error} onRetry={() => q.refetch()} title="Could not load the action requests" />;
  if (q.isLoading) return <Loading />;
  const rows = q.data ?? [];
  if (!rows.length)
    return (
      <div className="panel">
        <Empty
          icon={<ShieldAlert size={28} />}
          title={tab === "raised" ? "Nothing waiting for endorsement" : "No requests here"}
        />
      </div>
    );
  return (
    <div className="ar-list">
      {rows.map((a) => (
        <ArCard
          key={a.id}
          ar={a}
          onDecide={(kind) => onDecide(a, kind)}
          onApproveNow={onApproveNow && a.urgency === "urgent" ? () => onApproveNow(a) : undefined}
        />
      ))}
    </div>
  );
}
