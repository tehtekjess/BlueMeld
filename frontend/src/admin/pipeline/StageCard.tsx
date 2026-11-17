import type { ReactElement } from "react";
import { ArrowDown, ArrowUp, ChevronDown, Trash2 } from "lucide-react";
import { Button } from "@shared/ui/Button";
import type { QueryLike } from "@shared/ui/QueryState";
import type { ApiClientRow, Stage } from "../data";
import { ExternalStageFields } from "./ExternalStageFields";
import { stageDisplayLabel } from "./stages";

interface StageCardProps {
  stage: Stage;
  /** The stage's place in the pipeline: 0 is the Intel cell, the last one accepts. */
  index: number;
  count: number;
  /** The organization's display labels. */
  labels: Record<string, string>;
  /** The API clients an external stage's service account is chosen from. */
  clients: QueryLike<ApiClientRow[]>;
  onChange: (patch: Partial<Stage>) => void;
  onMove: (dir: -1 | 1) => void;
  onRemove: () => void;
}

/** One numbered review stage, after an arrow from the stage before it. */
export function StageCard(props: StageCardProps): ReactElement {
  const { stage: s, index: i } = props;
  const external = s.kind === "external";
  return (
    <div>
      <div className="stage-arrow">
        <ChevronDown size={18} />
      </div>
      <div className={`stage${external ? " external" : ""}`}>
        <div className="stage-n">{i + 1}</div>
        <div className="col" style={{ gap: 10 }}>
          <StageBadges {...props} />
          <StageBody {...props} />
        </div>
        <div className="stage-actions">{i > 0 && <StageActions {...props} />}</div>
      </div>
    </div>
  );
}

function StageBadges({ stage: s, index: i, count, labels }: StageCardProps): ReactElement {
  const external = s.kind === "external";
  return (
    <div className="row-wrap">
      <b>{stageDisplayLabel(s, labels)}</b>
      <span className={`badge ${external ? "badge-intel" : "badge-accent"}`}>
        {external ? "External service" : `Internal · ${s.owner_role}`}
      </span>
      {i === count - 1 && <span className="badge badge-ok">Accepts</span>}
      {(s.owner_role === "management" || (external && s.may_approve_actions)) && (
        <span className="badge">Approves action requests</span>
      )}
    </div>
  );
}

function StageBody({ stage: s, index: i, labels, clients, onChange }: StageCardProps): ReactElement {
  const mgmtLabel = labels.management || "Management";
  if (i === 0)
    return (
      <div className="small muted">
        The {labels.intel_cell || "Intel cell"} always reviews first. Its display label comes from Organization →
        Display labels ("{labels.intel_cell}").
      </div>
    );
  if (s.kind === "internal")
    return (
      <div className="small muted">
        Display label comes from Organization → Display labels ("
        {s.owner_role === "management" ? mgmtLabel : labels.intel_cell}").
        {s.owner_role === "management" && ` ${mgmtLabel} always approves action requests.`}
      </div>
    );
  return <ExternalStageFields stage={s} clients={clients} onChange={onChange} />;
}

function StageActions({ index: i, count, onMove, onRemove }: StageCardProps): ReactElement {
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        icon={<ArrowUp size={14} />}
        disabled={i <= 1}
        onClick={() => onMove(-1)}
        aria-label="Move up"
        title="Move up"
      />
      <Button
        size="sm"
        variant="ghost"
        icon={<ArrowDown size={14} />}
        disabled={i >= count - 1}
        onClick={() => onMove(1)}
        aria-label="Move down"
        title="Move down"
      />
      <Button
        size="sm"
        variant="ghost"
        icon={<Trash2 size={14} />}
        onClick={onRemove}
        aria-label="Remove stage"
        title="Remove stage"
      />
    </>
  );
}
