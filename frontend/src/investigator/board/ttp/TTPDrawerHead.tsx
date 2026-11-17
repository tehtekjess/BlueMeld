// The TTP drawer's header: the report's key, status and completeness, Steps | Full form, Check and
// Submit, the menu (replay, withdraw, reopen), and Close.
import type { ReactElement } from "react";
import { MoreHorizontal, Play, RotateCcw, X, XCircle } from "lucide-react";
import { CompletenessMeter } from "@shared/ttp/CompletenessMeter";
import { TtpKey } from "@shared/ttp/TtpKey";
import { TtpStatusPill } from "@shared/ttp/TtpStatusPill";
import { Button } from "@shared/ui/Button";
import { cx } from "@shared/ui/cx";
import { Menu } from "@shared/ui/Menu";
import type { TTPReport } from "@shared/types";
import { useBoardCtx } from "../ctx";
import { UNDER_REVIEW } from "./status";
import { SubmitButtons } from "./SubmitButtons";
import type { DrawerActions } from "./useDrawerActions";
import type { ReportView } from "./useReportLayout";

interface MenuProps {
  t: TTPReport;
  onReplay: () => void;
  onWithdraw: () => void;
  onReopen: () => void;
}

function DrawerMenu({ t, onReplay, onWithdraw, onReopen }: MenuProps): ReactElement {
  const b = useBoardCtx();
  // an archived incident is read-only: neither is offered (SPEC 2.20)
  const live = !b.board.archived;
  const withdrawable = live && b.perms.team && !UNDER_REVIEW.has(t.raw_status) && t.raw_status !== "withdrawn";
  const reopenable = live && b.perms.lead && (t.raw_status === "accepted" || t.raw_status === "withdrawn");
  return (
    <Menu
      align="right"
      trigger={(open) => (
        <Button size="sm" variant="ghost" icon={<MoreHorizontal size={15} />} onClick={open} aria-label="More" />
      )}
    >
      {(close) => (
        <>
          <button
            onClick={() => {
              close();
              onReplay();
            }}
          >
            <Play size={14} /> Replay on the map
          </button>
          {withdrawable && (
            <button
              onClick={() => {
                close();
                onWithdraw();
              }}
            >
              <XCircle size={14} /> Withdraw…
            </button>
          )}
          {reopenable && (
            <button
              onClick={() => {
                close();
                onReopen();
              }}
            >
              <RotateCcw size={14} /> Reopen for an update
            </button>
          )}
        </>
      )}
    </Menu>
  );
}

const VIEWS: readonly { value: ReportView; label: string }[] = [
  { value: "steps", label: "Steps" },
  { value: "form", label: "Full form" },
];

/** Steps | Full form: how an editable report shows. */
function ViewSwitch({ view, onView }: { view: ReportView; onView: (v: ReportView) => void }): ReactElement {
  return (
    <div className="seg seg-sm" role="group" aria-label="Show the report">
      {VIEWS.map((o) => (
        <button
          key={o.value}
          type="button"
          className={cx(o.value === view && "active")}
          aria-pressed={o.value === view}
          onClick={() => onView(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export interface TTPDrawerHeadProps {
  /** The report, once loaded. */
  t: TTPReport | undefined;
  editable: boolean;
  actions: DrawerActions;
  /** How an editable report shows, and a change of it. */
  view: ReportView;
  onView: (v: ReportView) => void;
  onWithdraw: () => void;
  onReopen: () => void;
  onClose: () => void;
}

export function TTPDrawerHead({
  t,
  editable,
  actions,
  view,
  onView,
  onWithdraw,
  onReopen,
  onClose,
}: TTPDrawerHeadProps): ReactElement {
  return (
    <header className="drawer-head ttp-head">
      <div className="ttp-head-main">
        {t ? (
          <>
            <TtpKey k={t.key} />
            <TtpStatusPill status={t.status_label} />
            <CompletenessMeter c={t.completeness} compact explain />
          </>
        ) : (
          <span className="muted">TTP report</span>
        )}
        <span className="spacer" />
        {t && editable && <ViewSwitch view={view} onView={onView} />}
        {t && editable && <SubmitButtons actions={actions} />}
      </div>
      <div className="ttp-head-end">
        {t && (
          <DrawerMenu t={t} onReplay={() => void actions.openReplay()} onWithdraw={onWithdraw} onReopen={onReopen} />
        )}
        <Button
          size="sm"
          variant="ghost"
          icon={<X size={16} />}
          onClick={onClose}
          aria-label="Close"
          title="Close (Esc)"
        />
      </div>
    </header>
  );
}
