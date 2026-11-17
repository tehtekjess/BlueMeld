import { useContext, useState, type ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2 } from "lucide-react";
import { api } from "@shared/api";
import { useLabels } from "@shared/auth";
import { plural } from "@shared/format";
import { toast } from "@shared/toast";
import type { Version } from "@shared/types";
import { Button } from "@shared/ui/Button";
import { Confirm } from "@shared/ui/Confirm";
import { cx } from "@shared/ui/cx";
import { mk } from "../data";
import { VersionLine } from "../VersionLine";
import { SkippedReport } from "./skipped";

interface AwaitingBlockProps {
  versions: Version[];
  /** Finishes the confirm title ("Accept 3 reports for INVOICE SPIDER?"). */
  subject: string;
  showActor?: boolean;
  showTeam?: boolean;
}

/** Reports awaiting a decision, with bulk accept. */
export function AwaitingBlock({
  versions,
  subject,
  showActor = true,
  showTeam = true,
}: AwaitingBlockProps): ReactElement | null {
  const qc = useQueryClient();
  const decidable = versions.filter((v) => v.can_decide);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState(false);
  const reportSkipped = useContext(SkippedReport);
  if (!versions.length) return null;
  const sel = decidable.filter((v) => picked.has(v.id));
  const toggle = (id: string, on: boolean): void => {
    const n = new Set(picked);
    if (on) n.add(id);
    else n.delete(id);
    setPicked(n);
  };
  // errors propagate: the confirm dialog stays open and shows them
  const accept = async (): Promise<void> => {
    // the keys as picked: a skipped version has usually left this list by the time the answer comes
    const keyOf = new Map(sel.map((v) => [v.id, v.key]));
    const r = await api.post<{ accepted: string[]; skipped: { id: string; reason: unknown }[] }>(
      "/management/versions/accept",
      { version_ids: sel.map((v) => v.id) },
    );
    reportSkipped(
      r.skipped.map((s) => ({
        id: s.id,
        key: keyOf.get(s.id) ?? s.id,
        reason: typeof s.reason === "string" ? s.reason : JSON.stringify(s.reason),
      })),
    );
    toast(
      r.skipped.length
        ? `Accepted ${r.accepted.length}; ${r.skipped.length} skipped`
        : `Accepted ${plural(r.accepted.length, "report")}`,
    );
    setPicked(new Set());
    void qc.invalidateQueries({ queryKey: mk.all });
  };

  return (
    <div className="mg-block">
      <div className="mg-block-head">
        <span className="section-title">Awaiting your decision</span>
        <span className="badge badge-accent">{versions.length}</span>
        <span className="spacer" />
        {decidable.length > 1 && (
          <label className="check small">
            <input
              type="checkbox"
              checked={sel.length === decidable.length}
              onChange={(e) => setPicked(new Set(e.target.checked ? decidable.map((v) => v.id) : []))}
            />{" "}
            Select all
          </label>
        )}
        {decidable.length > 0 && (
          <Button
            size="sm"
            variant="primary"
            icon={<CheckCircle2 size={14} />}
            disabled={!sel.length}
            onClick={() => setConfirm(true)}
          >
            Accept selected{sel.length ? ` (${sel.length})` : ""}
          </Button>
        )}
      </div>
      <ul className="mg-picklist">
        {versions.map((v) => (
          <li key={v.id} className={cx(picked.has(v.id) && "on")}>
            <input
              type="checkbox"
              aria-label={`Select ${v.key}`}
              checked={picked.has(v.id)}
              disabled={!v.can_decide}
              onChange={(e) => toggle(v.id, e.target.checked)}
              title={v.can_decide ? undefined : "No longer awaiting a decision"}
            />
            <VersionLine v={v} showActor={showActor} showTeam={showTeam} />
          </li>
        ))}
      </ul>
      {confirm && <AcceptConfirm sel={sel} subject={subject} onConfirm={accept} onClose={() => setConfirm(false)} />}
    </div>
  );
}

interface AcceptConfirmProps {
  sel: Version[];
  subject: string;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}

function AcceptConfirm({ sel, subject, onConfirm, onClose }: AcceptConfirmProps): ReactElement {
  const labels = useLabels();
  return (
    <Confirm
      title={`Accept ${plural(sel.length, "report")} ${subject}?`}
      body={
        <>
          <ul className="mg-confirm-list">
            {sel.map((v) => (
              <li key={v.id}>
                <span className="mono">{v.key}</span> {v.technique?.name || v.attack_id}
              </li>
            ))}
          </ul>
          <p className="muted small" style={{ marginTop: 8 }}>
            The teams and the {labels.intel_cell || "Intel cell"} are notified. You can still request more information
            on any of them later.
          </p>
        </>
      }
      confirmLabel="Accept"
      onConfirm={onConfirm}
      onClose={onClose}
    />
  );
}
