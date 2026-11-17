import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Forward, PlayCircle, Save } from "lucide-react";
import { useLabels } from "@shared/auth";
import { Button } from "@shared/ui/Button";
import { TtpKey } from "@shared/ttp/TtpKey";
import type { TTPReport, VersionDraft } from "@shared/types";
import { VersionState } from "../common/VersionState";
import { forwardLabel, forwardTitle } from "./forwarding";
import type { DraftActions } from "./useDraftActions";
import type { DraftBusy } from "./useVersionEditor";

interface VersionHeadProps {
  /** The report id from the URL. */
  id: string;
  t: TTPReport;
  d: VersionDraft;
  ro: boolean;
  dirty: boolean;
  /** The write in flight, if any; Save and Forward are both disabled while one runs. */
  busy: DraftBusy | null;
  canForward: boolean;
  /** Open items that block a forward. */
  blocking: number;
  actions: DraftActions;
}

/** The version check's title, the previous version, and Replay preview / Save / Forward. */
export function VersionHead(props: VersionHeadProps): ReactElement {
  const { id, t, d } = props;
  const labels = useLabels();
  return (
    <div className="page-head">
      <div className="titles">
        <div className="row small">
          <Link to={`/t/${id}`} className="row" style={{ gap: 4 }}>
            <ArrowLeft size={13} /> <TtpKey k={t.key} /> {t.title}
          </Link>
        </div>
        <h1>
          Version check: v{d.next_number} for {labels.management}
        </h1>
        <div className="sub">
          Everything here becomes part of the immutable version: the management text, TLP, change note, event
          descriptions, the evidence you release, and the replay compiled from them.
          {d.previous && (
            <>
              {" "}
              Previous: <Link to={`/versions/${d.previous.id}`}>v{d.previous.number}</Link>{" "}
              <VersionState state={d.previous.state} />
            </>
          )}
        </div>
      </div>
      <HeadActions {...props} />
    </div>
  );
}

function HeadActions({ d, ro, dirty, busy, canForward, blocking, actions }: VersionHeadProps): ReactElement {
  const labels = useLabels();
  return (
    <div className="row-wrap">
      <Button icon={<PlayCircle size={15} />} onClick={actions.previewReplay}>
        Replay preview
      </Button>
      {!ro && (
        <>
          <Button
            icon={<Save size={15} />}
            busy={busy === "save"}
            disabled={!dirty || busy !== null}
            onClick={actions.saveNow}
          >
            {dirty ? "Save changes" : "Saved"}
          </Button>
          <Button
            variant="primary"
            icon={<Forward size={15} />}
            busy={busy === "forward"}
            disabled={!canForward || (blocking > 0 && !dirty) || busy !== null}
            onClick={actions.forward}
            title={forwardTitle(canForward, blocking, labels.intel_cell)}
          >
            {forwardLabel(d)}
          </Button>
        </>
      )}
    </div>
  );
}
