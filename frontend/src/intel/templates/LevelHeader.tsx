import type { ReactElement } from "react";
import { Eye, Save, Trash2, Undo2 } from "lucide-react";
import { fmtTime } from "@shared/format";
import { Button } from "@shared/ui/Button";
import { cx } from "@shared/ui/cx";
import type { ResolvedTemplate } from "@shared/types";
import { levelId, type TemplateRow } from "./fields";

interface LevelHeaderProps {
  /** null for the base template. */
  attackId: string | null;
  name: string;
  parent: string | null | undefined;
  row: TemplateRow | undefined;
  resolved: ResolvedTemplate | undefined;
  dirty: boolean;
  /** Why the level can't be saved yet. */
  problems: string[];
  busy: boolean;
  onPreview: () => void;
  onDelete: () => void;
  onDiscard: () => void;
  onSave: () => void;
}

/** A level's title, inheritance and save state, with its actions. */
export function LevelHeader(props: LevelHeaderProps): ReactElement {
  const { attackId, row, dirty, problems, busy, onPreview, onDelete, onDiscard, onSave } = props;
  const isBase = attackId === null;
  return (
    <div className="panel panel-pad">
      <div className="row-wrap">
        <LevelTitle {...props} />
        <Button icon={<Eye size={14} />} onClick={onPreview}>
          Resolved form
        </Button>
        {!isBase && row && (
          <Button variant="ghost" icon={<Trash2 size={14} />} onClick={onDelete}>
            Delete override
          </Button>
        )}
        {dirty && (
          <Button variant="ghost" icon={<Undo2 size={14} />} onClick={onDiscard}>
            Discard
          </Button>
        )}
        <Button
          variant="primary"
          icon={<Save size={14} />}
          busy={busy}
          disabled={!dirty || problems.length > 0}
          onClick={onSave}
        >
          {dirty ? "Save" : "Saved"}
        </Button>
      </div>
      {problems.length > 0 && dirty && (
        <div className="callout callout-warn small" style={{ marginTop: 10 }}>
          {problems.map((p) => (
            <div key={p}>{p}</div>
          ))}
        </div>
      )}
    </div>
  );
}

function LevelTitle({ attackId, name, parent, row, resolved }: LevelHeaderProps): ReactElement {
  return (
    <div className="grow">
      <h2 className="tpl-title">
        {attackId === null ? (
          "Base template"
        ) : (
          <>
            <span className="mono">{attackId}</span> {name}
          </>
        )}
      </h2>
      <div className="muted small">
        {attackId === null ? (
          "Every TTP report starts from these fields; techniques override or extend them."
        ) : (
          <>
            Inherits from {parent ? <span className="mono">{parent}</span> : "the base template"}. Fields here are
            partial: set only what differs.
          </>
        )}
        {row?.updated_at && <> · saved {fmtTime(row.updated_at)}</>}
      </div>
      {resolved && <Chain chain={resolved.chain} attackId={attackId} />}
    </div>
  );
}

/** The levels the technique resolves through, this one highlighted. */
function Chain({ chain, attackId }: { chain: (string | null)[]; attackId: string | null }): ReactElement {
  return (
    <div className="tpl-chain small">
      Chain:{" "}
      {chain.map((c, i) => (
        <span key={i}>
          {i > 0 && " → "}
          <span className={cx("mono", levelId(c) === levelId(attackId) && "on")}>{levelId(c)}</span>
        </span>
      ))}
    </div>
  );
}
