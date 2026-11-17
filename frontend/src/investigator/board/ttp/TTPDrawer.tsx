// The TTP report drawer: author a report while the board stays in view (step by step or as the full
// form), check it against its template, submit it to the Intel cell, and follow it through review.
import { useEffect, useRef, useState, type ReactElement } from "react";
import { api } from "@shared/api";
import { Confirm } from "@shared/ui/Confirm";
import { toast } from "@shared/toast";
import type { TTPReport } from "@shared/types";
import { useTTPReport } from "../../data";
import { ReplayOverlay } from "../common/ReplayOverlay";
import { useBoardCtx } from "../ctx";
import { editableHere } from "./status";
import { TTPDrawerBody } from "./TTPDrawerBody";
import { TTPDrawerHead } from "./TTPDrawerHead";
import { useDrawerActions } from "./useDrawerActions";
import { useReportSteps, useReportView, type ReportView } from "./useReportLayout";

interface ConfirmProps {
  /** The drawer's report id. */
  id: string;
  t: TTPReport;
  onClose: () => void;
}

/** What withdrawing does; an accepted version is recalled with the reason (SPEC 2.6). */
function withdrawText(t: TTPReport, management: string): string {
  const base =
    "Withdrawn reports leave the pipeline and the map (a lead can reopen them). Use this for duplicates and reports that turned out wrong.";
  const v = t.current_version;
  return v?.state === "accepted"
    ? `${base} Its accepted v${v.number} is recalled from ${management}, with your reason.`
    : base;
}

function WithdrawConfirm({ id, t, onClose }: ConfirmProps): ReactElement {
  const b = useBoardCtx();
  return (
    <Confirm
      title={`Withdraw ${t.key}?`}
      body={withdrawText(t, b.labels.management || "Management")}
      requireText="Why (for example: duplicate of BLUE1-T4)"
      confirmLabel="Withdraw"
      danger
      onConfirm={async (reason) => {
        // a refusal stays in the dialog (Confirm shows the server's reason)
        await api.post(`/ttp-reports/${id}/withdraw`, { reason });
        toast(`${t.key} withdrawn`);
        await b.changed();
      }}
      onClose={onClose}
    />
  );
}

function ReopenConfirm({ id, t, onClose }: ConfirmProps): ReactElement {
  const b = useBoardCtx();
  const intel = b.labels.intel_cell || "Intel cell";
  return (
    <Confirm
      title={`Reopen ${t.key}?`}
      body={`It becomes a draft again. When you submit it, the ${intel} reviews the change and ${b.labels.management || "Management"} receives the next version; earlier versions stay readable.`}
      confirmLabel="Reopen"
      onConfirm={async () => {
        await api.post(`/ttp-reports/${id}/reopen`);
        toast(`${t.key} reopened`);
        await b.changed();
      }}
      onClose={onClose}
    />
  );
}

export interface TTPDrawerProps {
  /** The TTP report to show. */
  id: string;
  onClose: () => void;
}

/** The TTP report drawer over the side pane. Escape closes the replay first, then the drawer. */
export function TTPDrawer({ id, onClose }: TTPDrawerProps): ReactElement {
  const b = useBoardCtx();
  const q = useTTPReport(id);
  const t = q.data;
  const ref = useRef<HTMLElement | null>(null);
  const editable = editableHere(t, b);
  const [view, setView] = useReportView();
  const steps = useReportSteps(id, t);
  const stepped = editable && view === "steps";
  const actions = useDrawerActions(id, ref, {
    // step by step, a refused submit shows the last step, with the gaps that held it back
    onRefused: () => {
      if (stepped) steps.show("check", { kind: "gaps" });
    },
  });
  const [withdrawing, setWithdrawing] = useState(false);
  const [reopening, setReopening] = useState(false);
  // a field being typed in saves before the other view replaces it
  const chooseView = (v: ReportView): void => void actions.settle().then(() => setView(v));

  useEffect(() => ref.current?.focus({ preventScroll: true }), [id]);

  return (
    <aside
      className="drawer ttp-drawer"
      ref={ref}
      tabIndex={-1}
      role="dialog"
      aria-label={t ? `TTP report ${t.key}` : "TTP report"}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented) return;
        e.stopPropagation();
        if (actions.replay) actions.closeReplay();
        else onClose();
      }}
    >
      <TTPDrawerHead
        t={t}
        editable={editable}
        actions={actions}
        view={view}
        onView={chooseView}
        onWithdraw={() => setWithdrawing(true)}
        onReopen={() => setReopening(true)}
        onClose={onClose}
      />
      <div className="drawer-body">
        <TTPDrawerBody q={q} editable={editable} actions={actions} steps={stepped ? steps : null} />
      </div>
      {withdrawing && t && <WithdrawConfirm id={id} t={t} onClose={() => setWithdrawing(false)} />}
      {reopening && t && <ReopenConfirm id={id} t={t} onClose={() => setReopening(false)} />}
      {actions.replay && t && (
        <ReplayOverlay
          keyframes={actions.replay}
          title={`${t.key} ${t.title}`}
          subtitle="Draft replay of this report's events"
          onClose={actions.closeReplay}
        />
      )}
    </aside>
  );
}
