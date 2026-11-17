import { useMemo, useState, type ReactElement } from "react";
import { useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { useLabels } from "@shared/auth";
import type { ActionRequest } from "@shared/types";
import { cx } from "@shared/ui/cx";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { Tabs } from "@shared/ui/Tabs";
import { ApproveDialog } from "./actions/ApproveDialog";
import { ArCard, type ArDecision } from "./actions/ArCard";
import { DenyDialog } from "./actions/DenyDialog";
import { AR_STATUS } from "./constants";
import { useActionRequests } from "./data";

type Tab = "endorsed" | "all";

/** What each tab says when it lists nothing. */
const EMPTY_TITLE: Readonly<Record<Tab, string>> = {
  endorsed: "No action requests are waiting for approval",
  all: "No action requests yet",
};

/** The Approve or Deny dialog open on one request. */
interface Deciding {
  /** The request as it was when the dialog opened. */
  a: ActionRequest;
  decision: ArDecision;
}

/** Action requests the Intel cell endorsed, for Management to approve or deny, and all requests. */
export function ActionsPage(): ReactElement {
  const labels = useLabels();
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>("endorsed");
  const [status, setStatus] = useState<string>("");
  // The page holds the open dialog: a live refresh that moves the request out of the list (someone else
  // decided it) must not close the dialog under the user without a word.
  const [deciding, setDeciding] = useState<Deciding | null>(null);
  const awaiting = useActionRequests("endorsed");
  const all = useActionRequests("all");
  const current = tab === "endorsed" ? awaiting : all;
  const statuses = useMemo(() => statusChoices(all.data, status), [all.data, status]);
  const shown = shownRows(current.data, tab === "all" ? status : "");
  const intel = labels.intel_cell || "Intel cell";
  const refresh = (): void => void qc.invalidateQueries({ queryKey: ["mgmt"] });

  return (
    <div className="page mg-page">
      <ActionsHead intel={intel} />
      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        tabs={[
          { value: "endorsed", label: "Awaiting approval", count: awaiting.data?.length },
          { value: "all", label: "All requests", count: all.data?.length },
        ]}
      />
      {tab === "endorsed" && (
        <WaitingForIntel intelLabel={intel} onDecide={(a, decision) => setDeciding({ a, decision })} />
      )}
      {tab === "all" && statuses.length > 1 && (
        <StatusFilter statuses={statuses} value={status} onChange={setStatus} intelLabel={intel} />
      )}
      <ActionList
        query={current}
        shown={shown}
        emptyTitle={EMPTY_TITLE[tab]}
        intelLabel={intel}
        onDecide={(a, decision) => setDeciding({ a, decision })}
      />
      {deciding && (
        <DecisionDialog
          deciding={deciding}
          latest={latestOf(deciding.a, all.data, awaiting.data)}
          onClose={() => setDeciding(null)}
          onDone={refresh}
        />
      )}
    </div>
  );
}

interface WaitingForIntelProps {
  intelLabel: string;
  onDecide: (a: ActionRequest, decision: ArDecision) => void;
}

/** Urgent requests the Intel cell has not yet endorsed: Management sees them, and their evidence, as soon as they
 * are raised (nothing when there are none). */
function WaitingForIntel({ intelLabel, onDecide }: WaitingForIntelProps): ReactElement | null {
  const waiting = (useActionRequests("raised").data ?? []).filter(
    (a) => a.status === "raised" && a.urgency === "urgent",
  );
  if (!waiting.length) return null;
  return (
    <section className="mg-waiting" aria-label={`Urgent, waiting for the ${intelLabel}`}>
      <h2 className="section-title">
        Urgent, waiting for the {intelLabel} ({waiting.length})
      </h2>
      <p className="muted small">
        You see these as soon as the team raises them. Approve them once the {intelLabel} endorses them; its lead can
        approve one on your word.
      </p>
      <ul className="mg-arlist">
        {waiting.map((a) => (
          <li key={a.id}>
            <ArCard a={a} intelLabel={intelLabel} onDecide={(decision) => onDecide(a, decision)} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function ActionsHead({ intel }: { intel: string }): ReactElement {
  return (
    <div className="page-head">
      <div className="titles">
        <h1>Action requests</h1>
        <div className="sub">
          Containment the teams asked for, endorsed by the {intel}. Approval routes the task to its executor group.
        </div>
      </div>
    </div>
  );
}

/** The requests in `status`, or all of them for "". */
function shownRows(rows: ActionRequest[] | undefined, status: string): ActionRequest[] {
  return (rows ?? []).filter((a) => !status || a.status === status);
}

/** The statuses the filter offers: those present, and the one chosen even when no request has it any more. */
function statusChoices(rows: ActionRequest[] | undefined, chosen: string): string[] {
  return [...new Set([...(rows ?? []).map((a) => a.status), ...(chosen ? [chosen] : [])])];
}

/** The request as the lists have it now (all requests, else those awaiting approval), if they still have it. */
function latestOf(
  a: ActionRequest,
  all: ActionRequest[] | undefined,
  awaiting: ActionRequest[] | undefined,
): ActionRequest | undefined {
  return (all ?? awaiting)?.find((x) => x.id === a.id);
}

interface DecisionDialogProps {
  deciding: Deciding;
  /** The request as the lists have it now; it may have moved on since the dialog opened. */
  latest: ActionRequest | undefined;
  onClose: () => void;
  onDone: () => void;
}

/** Approve or Deny on the request, as it is now: the dialog says so when someone else has decided it. */
function DecisionDialog({ deciding, latest, onClose, onDone }: DecisionDialogProps): ReactElement {
  const a = latest ?? deciding.a;
  const Dialog = deciding.decision === "approve" ? ApproveDialog : DenyDialog;
  return <Dialog a={a} onClose={onClose} onDone={onDone} />;
}

interface StatusFilterProps {
  statuses: string[];
  value: string;
  onChange: (status: string) => void;
  intelLabel: string;
}

function StatusFilter({ statuses, value, onChange, intelLabel }: StatusFilterProps): ReactElement {
  return (
    <div className="mg-filters">
      <div className="seg">
        <button className={cx(!value && "active")} onClick={() => onChange("")}>
          All
        </button>
        {statuses.map((s) => (
          <button key={s} className={cx(value === s && "active")} onClick={() => onChange(s)}>
            {AR_STATUS[s]?.label.replace("Intel cell", intelLabel) || s}
          </button>
        ))}
      </div>
    </div>
  );
}

interface ActionListProps {
  query: UseQueryResult<ActionRequest[]>;
  shown: ActionRequest[];
  emptyTitle: string;
  intelLabel: string;
  onDecide: (a: ActionRequest, decision: ArDecision) => void;
}

function ActionList({ query, shown, emptyTitle, intelLabel, onDecide }: ActionListProps): ReactElement {
  if (query.isLoading) return <Loading />;
  if (query.error && !query.data)
    return <LoadError error={query.error} title="Could not load the action requests" onRetry={() => query.refetch()} />;
  if (shown.length === 0) return <Empty icon={<ShieldCheck size={28} />} title={emptyTitle} />;
  return (
    <ul className="mg-arlist">
      {shown.map((a) => (
        <li key={a.id}>
          <ArCard a={a} intelLabel={intelLabel} onDecide={(decision) => onDecide(a, decision)} />
        </li>
      ))}
    </ul>
  );
}
