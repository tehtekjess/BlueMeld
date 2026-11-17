import type { ReactElement } from "react";
import { Eye, EyeOff } from "lucide-react";
import { useLabels } from "@shared/auth";
import { Button } from "@shared/ui/Button";
import { cx } from "@shared/ui/cx";
import { evidenceUrl } from "@shared/board/evidence";
import type { Evidence, VersionDraft } from "@shared/types";

interface ReleasedEvidenceProps {
  d: VersionDraft;
  /** Released (management-visible) evidence by id. */
  visible: Record<string, boolean>;
  onVisible: (visible: Record<string, boolean>) => void;
  ro: boolean;
}

/** The report's evidence, each released to Management or withheld. */
export function ReleasedEvidence({ d, visible, onVisible, ro }: ReleasedEvidenceProps): ReactElement {
  const labels = useLabels();
  const live = d.evidence.filter((e) => !e.tombstoned);
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Evidence released to {labels.management}</h3>
        <span className="muted small">{labels.management} sees no raw evidence unless you release it here</span>
      </div>
      <ul className="ve-evidence">
        {live.map((e) => (
          <EvidenceItem
            key={e.id}
            e={e}
            released={visible[e.id]}
            onToggle={() => onVisible({ ...visible, [e.id]: !visible[e.id] })}
            ro={ro}
          />
        ))}
        {!live.length && <li className="muted small">The report cites no evidence.</li>}
      </ul>
    </section>
  );
}

interface EvidenceItemProps {
  e: Evidence;
  released: boolean | undefined;
  onToggle: () => void;
  ro: boolean;
}

function EvidenceItem({ e, released, onToggle, ro }: EvidenceItemProps): ReactElement {
  return (
    <li className={cx(released && "on")}>
      {e.kind === "image" ? (
        <img src={evidenceUrl(e.id)} alt="" className="ve-thumb" />
      ) : (
        <div className="ve-thumb doc">{e.kind}</div>
      )}
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="ellipsis">{e.caption || e.filename || "Pasted excerpt"}</div>
        {e.text && <div className="mono tiny muted ellipsis">{e.text.split("\n")[0]}</div>}
      </div>
      <Button
        size="sm"
        variant={released ? "primary" : "default"}
        icon={released ? <Eye size={13} /> : <EyeOff size={13} />}
        onClick={onToggle}
        aria-pressed={!!released}
        disabled={ro}
      >
        {released ? "Released" : "Withheld"}
      </Button>
    </li>
  );
}
