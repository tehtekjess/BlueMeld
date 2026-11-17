import { useState, type ReactElement } from "react";
import { Link } from "react-router-dom";
import { PlayCircle } from "lucide-react";
import { fmtTime } from "@shared/format";
import { Button } from "@shared/ui/Button";
import { Modal } from "@shared/ui/Modal";
import { QueryView } from "@shared/ui/QueryView";
import { Tlp } from "@shared/ui/Tlp";
import { TtpKey } from "@shared/ttp/TtpKey";
import type { BriefVersion } from "@shared/types";
import { VersionState } from "../common/VersionState";
import { ActorReplayOverlay } from "./ActorReplayOverlay";
import { fetchBriefReplay, useBriefVersion } from "./data";
import { MovedNote } from "./MovedNote";
import { SummaryView } from "./SummaryView";

interface BriefVersionModalProps {
  /** The published brief's id. */
  id: string;
  onClose: () => void;
}

/** One published brief as Management received it, with its replay. */
export function BriefVersionModal({ id, onClose }: BriefVersionModalProps): ReactElement {
  const q = useBriefVersion(id);
  const [replay, setReplay] = useState(false);
  const v = q.data;
  const actorName = v?.threat_actor?.name || "Actor";
  return (
    <Modal wide title={v ? `${actorName} brief v${v.number}` : "Brief"} onClose={onClose}>
      <QueryView query={q} errorTitle="Could not load the brief">
        {(brief) => <BriefVersionBody v={brief} onReplay={() => setReplay(true)} onClose={onClose} />}
      </QueryView>
      {replay && v && (
        <ActorReplayOverlay
          load={() => fetchBriefReplay(id)}
          name={`${actorName} · brief v${v.number}`}
          onClose={() => setReplay(false)}
        />
      )}
    </Modal>
  );
}

interface BriefVersionBodyProps {
  v: BriefVersion;
  onReplay: () => void;
  /** Closes the dialog; a version link closes it on the way. */
  onClose: () => void;
}

function BriefVersionBody({ v, onReplay, onClose }: BriefVersionBodyProps): ReactElement {
  const versions = v.versions ?? [];
  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="row-wrap small muted">
        <Tlp tlp={v.tlp} /> published {fmtTime(v.published_at)} by {v.published_by_name} · {v.report_count} reports
        <span className="spacer" />
        <Button size="sm" icon={<PlayCircle size={13} />} onClick={onReplay}>
          Replay as published
        </Button>
      </div>
      {v.change_note && <div className="callout small">{v.change_note}</div>}
      <MovedNote v={v} full />
      <p style={{ whiteSpace: "pre-wrap", margin: 0 }}>{v.brief_text}</p>
      <SummaryView s={v.summary} />
      {versions.length > 0 && (
        <div>
          <div className="section-title">Versions in this brief</div>
          <ul className="plain-list">
            {versions.map((x) => (
              <li key={x.id} className="row small" style={{ gap: 6 }}>
                <TtpKey k={x.key} />
                <Link to={`/versions/${x.id}`} onClick={onClose} className="ellipsis">
                  {x.title} v{x.number}
                </Link>
                <VersionState state={x.state} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
