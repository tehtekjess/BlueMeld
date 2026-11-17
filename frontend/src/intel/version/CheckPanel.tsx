import type { ReactElement } from "react";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { useLabels } from "@shared/auth";
import { Tlp } from "@shared/ui/Tlp";
import { ObservablePill } from "@shared/board/ObservablePill";
import type { DraftGap, VersionDraft } from "@shared/types";
import { IocDecision } from "../common/IocDecision";
import { gapKey, type CheckSummary } from "./checkItems";
import { GapLine } from "./GapLine";

interface CheckPanelProps {
  d: VersionDraft;
  summary: CheckSummary;
  dirty: boolean;
  ro: boolean;
  /** The TLP being edited, shown as the current marking. */
  tlp: string;
  onWaive: (g: DraftGap) => void;
  onIocDecided: () => void;
}

/** The version check: what still blocks a forward, with IOC vetting for the observables it names. */
export function CheckPanel({ d, summary, dirty, ro, tlp, onWaive, onIocDecided }: CheckPanelProps): ReactElement {
  const labels = useLabels();
  const { blocking } = summary;
  return (
    <aside className="ve-check">
      <div className="panel">
        <div className="panel-head">
          <h3>Version check</h3>
          {blocking.length ? (
            <span className="badge badge-danger">{blocking.length} open</span>
          ) : (
            <span className="badge badge-ok">ready</span>
          )}
        </div>
        <div className="panel-pad col" style={{ gap: 8 }}>
          {dirty && (
            <div className="callout callout-info small">
              <AlertTriangle size={14} /> Unsaved changes; save to re-run the check.
            </div>
          )}
          {!summary.check.length && (
            <div className="callout callout-ok small">
              <CheckCircle2 size={14} /> Every event has a management description, IOCs are vetted, and the text, TLP,
              and change note are set.
            </div>
          )}
          {summary.general.map((g) => (
            <GapLine key={gapKey(g)} gap={g} canWaive={!ro} onWaive={() => onWaive(g)} />
          ))}
          {summary.observables.map((g) => (
            <ObservableItem key={gapKey(g)} d={d} g={g} ro={ro} onWaive={onWaive} onIocDecided={onIocDecided} />
          ))}
          {summary.onEvents > 0 && (
            <div className="muted small">{summary.onEvents} item(s) on events (shown inline).</div>
          )}
          <p className="muted tiny" style={{ margin: 0 }}>
            The management text, TLP, and change note cannot be waived. Other items can be waived by the{" "}
            {labels.intel_cell} lead with a reason that travels with the version.
          </p>
          <div className="row small muted" style={{ marginTop: 6 }}>
            Current marking: <Tlp tlp={tlp || null} />
          </div>
        </div>
      </div>
    </aside>
  );
}

interface ObservableItemProps {
  d: VersionDraft;
  g: DraftGap;
  ro: boolean;
  onWaive: (g: DraftGap) => void;
  onIocDecided: () => void;
}

/** A check item about an observable, with the IOC decision on it. */
function ObservableItem({ d, g, ro, onWaive, onIocDecided }: ObservableItemProps): ReactElement {
  const o = d.snapshot.observables.find((x) => x.observable_id === g.target_id);
  return (
    <div className="col" style={{ gap: 4 }}>
      <GapLine gap={g} canWaive={!ro} onWaive={() => onWaive(g)} />
      {o && (
        <div className="row-wrap" style={{ gap: 6, paddingLeft: 22 }}>
          <ObservablePill o={o} />
          <IocDecision obsId={o.observable_id} state={o.ioc} compact onDone={onIocDecided} />
        </div>
      )}
    </div>
  );
}
