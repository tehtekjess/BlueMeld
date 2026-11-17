import type { ReactElement } from "react";
import { useLabels } from "@shared/auth";
import type { TTPReport, VersionDraft } from "@shared/types";
import { useIsLead } from "../common/hooks";
import { ReplayOverlay } from "../common/ReplayOverlay";
import { WITH_INTEL } from "../constants";
import { ChangesPanel } from "./ChangesPanel";
import { CheckPanel } from "./CheckPanel";
import { summarizeCheck } from "./checkItems";
import { fetchReplayPreview } from "./data";
import { DraftTextSection } from "./DraftTextSection";
import { ReleasedEvidence } from "./ReleasedEvidence";
import { ReplayEvents } from "./ReplayEvents";
import { useDraftActions } from "./useDraftActions";
import type { VersionEditorState } from "./useVersionEditor";
import { VersionHead } from "./VersionHead";
import { VersionNotices } from "./VersionNotices";
import { WaiveDialog } from "./WaiveDialog";

interface VersionCheckProps {
  /** The report id from the URL. */
  id: string;
  t: TTPReport;
  d: VersionDraft;
  ed: VersionEditorState;
}

/** The loaded version check: the draft's parts on the left, the check list on the right. */
export function VersionCheck({ id, t, d, ed }: VersionCheckProps): ReactElement {
  const labels = useLabels();
  const ro = !useIsLead();
  const summary = summarizeCheck(d.check);
  const canForward = WITH_INTEL.has(t.raw_status);
  const actions = useDraftActions({ id, d, ed, ro });
  const { edits, setEdit } = ed;
  return (
    <div className="page ve">
      <VersionHead
        id={id}
        t={t}
        d={d}
        ro={ro}
        dirty={ed.dirty}
        busy={actions.busy}
        canForward={canForward}
        blocking={summary.blocking.length}
        actions={actions}
      />
      <VersionNotices t={t} d={d} ro={ro} canForward={canForward} />
      <div className="ve-grid">
        <div className="col" style={{ gap: 16, minWidth: 0 }}>
          <DraftTextSection d={d} edits={edits} setEdit={setEdit} ro={ro} />
          <ReplayEvents
            d={d}
            byTarget={summary.byTarget}
            descs={edits.descs}
            onDescs={(descs) => setEdit("descs", descs)}
            ro={ro}
            onWaive={ed.setWaiveGap}
          />
          <ReleasedEvidence d={d} visible={edits.visible} onVisible={(v) => setEdit("visible", v)} ro={ro} />
          <ChangesPanel
            previous={d.previous}
            prevQ={ed.prevQ}
            snap={d.snapshot}
            draft={{ text: edits.text, tlp: edits.tlp, descs: edits.descs }}
          />
        </div>
        <CheckPanel
          d={d}
          summary={summary}
          dirty={ed.dirty}
          ro={ro}
          tlp={edits.tlp}
          onWaive={ed.setWaiveGap}
          onIocDecided={actions.afterIocDecision}
        />
      </div>
      {ed.waiveGap && <WaiveDialog id={id} gap={ed.waiveGap} ed={ed} />}
      {ed.replay && (
        <ReplayOverlay
          title={`${t.key} ${t.title}`}
          subtitle={`Preview of v${d.next_number} as ${labels.management} will see it`}
          load={() => fetchReplayPreview(id)}
          onClose={() => ed.setReplay(false)}
        />
      )}
    </div>
  );
}
