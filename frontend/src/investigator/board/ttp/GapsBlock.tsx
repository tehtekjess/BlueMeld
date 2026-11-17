// "Before you submit": the template items still to fill, and the ones waived (with why).
import { useState, type ReactElement } from "react";
import { AlertTriangle, CheckCircle2, FileWarning, Undo2 } from "lucide-react";
import { api } from "@shared/api";
import { Button } from "@shared/ui/Button";
import { cx } from "@shared/ui/cx";
import { Term } from "@shared/ui/Term";
import { useSubmit } from "@shared/ui/useSubmit";
import { plural } from "@shared/format";
import type { Gap, LiveGap, TTPReport } from "@shared/types";
import { useBoardCtx } from "../ctx";
import { focusField, gapRows, isOpen, isWaived, type GapRow } from "./gapRows";

/** The one waiver being written, shared by the rows. */
interface Waiver {
  /** The row being waived (its key), if any. */
  key: string | null;
  reason: string;
  setReason: (r: string) => void;
  start: (key: string) => void;
  /** Waive or undo; on success the waiver closes and the board refreshes. One at a time. */
  call: (fn: () => Promise<unknown>) => void;
  /** A waive or undo is in flight. */
  busy: boolean;
}

function GapIcon({ waived, blocking }: { waived: boolean; blocking: boolean }): ReactElement {
  if (waived) return <CheckCircle2 size={15} color="var(--muted)" />;
  if (blocking) return <AlertTriangle size={15} color="var(--danger)" />;
  return <FileWarning size={15} color="var(--warn)" />;
}

function WaiveInput({ ttpId, gapId, waiver }: { ttpId: string; gapId: string; waiver: Waiver }): ReactElement {
  const b = useBoardCtx();
  const waive = (): void =>
    waiver.call(() => api.post(`/ttp-reports/${ttpId}/gaps/${gapId}/waive`, { reason: waiver.reason }));
  return (
    <div className="row" style={{ marginTop: 6 }}>
      <input
        className="input input-sm"
        autoFocus
        value={waiver.reason}
        onChange={(e) => waiver.setReason(e.target.value)}
        placeholder={`Why this does not apply (the ${b.labels.intel_cell || "Intel cell"} sees it)`}
        onKeyDown={(e) => {
          if (e.key === "Enter" && waiver.reason.trim()) waive();
        }}
      />
      <Button size="sm" variant="primary" busy={waiver.busy} disabled={!waiver.reason.trim()} onClick={waive}>
        Waive
      </Button>
    </div>
  );
}

/** The key of a row: its stored id, or its code until stored. */
function gapKey(r: GapRow): string {
  return r.stored?.id || r.g.code;
}

/** Which controls a row offers. */
function gapControls(r: GapRow, editing: boolean): { waive: boolean; check: boolean; undo: boolean } {
  const waived = isWaived(r);
  return {
    waive: !waived && !editing && (r.stored?.waivable ?? false),
    check: !waived && !r.stored && r.g.blocking && r.g.waivable !== false,
    undo: waived && !!r.stored,
  };
}

interface GapItemProps {
  row: GapRow;
  ttpId: string;
  waiver: Waiver;
  onCheck: () => void;
  onGap: (g: LiveGap | Gap) => void;
}

/** The gap's text (a click goes to its field), its waiver reason, and the waiver being written. */
function GapText({ row, ttpId, waiver, onGap }: Omit<GapItemProps, "onCheck">): ReactElement {
  const { g, stored: s } = row;
  return (
    <div className="grow">
      <button type="button" className="gap-text" onClick={() => onGap(g)}>
        {g.text}
      </button>
      {isWaived(row) && <div className="small muted">Waived: {s?.waiver_reason || g.waiver_reason}</div>}
      {waiver.key === gapKey(row) && s && <WaiveInput ttpId={ttpId} gapId={s.id} waiver={waiver} />}
    </div>
  );
}

/** Waive, Check to waive (a live gap must be stored first), or Undo a waiver. */
function GapControls({ row, ttpId, waiver, onCheck }: GapItemProps): ReactElement {
  const s = row.stored;
  const key = gapKey(row);
  const controls = gapControls(row, waiver.key === key);
  return (
    <>
      {controls.waive && (
        <Button size="sm" variant="ghost" onClick={() => waiver.start(key)}>
          Waive
        </Button>
      )}
      {controls.check && (
        <button
          type="button"
          className="linklike tiny"
          onClick={onCheck}
          title="Check stores the gaps so they can be waived"
        >
          Check to waive
        </button>
      )}
      {controls.undo && s && (
        <Button
          size="sm"
          variant="ghost"
          icon={<Undo2 size={12} />}
          busy={waiver.busy}
          onClick={() => waiver.call(() => api.del(`/ttp-reports/${ttpId}/gaps/${s.id}/waive`))}
        >
          Undo
        </Button>
      )}
    </>
  );
}

function GapItem(props: GapItemProps): ReactElement {
  const { g } = props.row;
  const waived = isWaived(props.row);
  return (
    <li className={cx("gap", waived && "waived", g.blocking && "blocking")}>
      <div className="row" style={{ alignItems: "flex-start", gap: 8 }}>
        <GapIcon waived={waived} blocking={g.blocking} />
        <GapText row={props.row} ttpId={props.ttpId} waiver={props.waiver} onGap={props.onGap} />
        <GapControls {...props} />
      </div>
    </li>
  );
}

export interface GapsBlockProps {
  t: TTPReport;
  /** The gaps a refused submit named: shows that the submit did not go through. */
  blockers: Gap[] | null;
  /** Check: stores the gaps so they can be waived. */
  onCheck: () => void;
  /** A click on a gap's text: by default it goes to the gap's field (the step-by-step report first shows
   * the field's step). */
  onGap?: (g: LiveGap | Gap) => void;
}

export function GapsBlock({ t, blockers, onCheck, onGap = focusField }: GapsBlockProps): ReactElement {
  const b = useBoardCtx();
  const [waiving, setWaiving] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const rows = gapRows(t);
  const blocking = rows.filter(isOpen).length;
  const { submit: call, busy } = useSubmit(async (fn: () => Promise<unknown>) => {
    await fn();
    setWaiving(null);
    setReason("");
    await b.changed();
  });
  const waiver: Waiver = {
    key: waiving,
    reason,
    setReason,
    start: (key) => {
      setWaiving(key);
      setReason("");
    },
    call: (fn) => void call(fn),
    busy,
  };
  return (
    <section className="tf-sec tf-gaps">
      <div className="tf-label row" style={{ gap: 6 }}>
        Before you submit
        <span className={cx("badge", blocking ? "badge-warn" : "badge-ok")}>
          {blocking ? `${plural(blocking, "item")} to fill or waive` : "ready"}
        </span>
      </div>
      <div className="muted small">
        Each <Term id="gap">gap</Term> is something the technique's template asks for: fill it, or{" "}
        <Term id="waiver">waive</Term> it with a reason.
      </div>
      {blockers && blockers.length > 0 && blocking > 0 && (
        <div className="callout callout-danger small">
          <AlertTriangle size={14} /> Not submitted: fill or waive the {plural(blocking, "required item")} below.
        </div>
      )}
      {!rows.length ? (
        <div className="callout callout-ok small">
          <CheckCircle2 size={14} /> Every template item is covered.
        </div>
      ) : (
        <ul className="gaps">
          {rows.map((r) => (
            <GapItem key={gapKey(r)} row={r} ttpId={t.id} waiver={waiver} onCheck={onCheck} onGap={onGap} />
          ))}
        </ul>
      )}
    </section>
  );
}
