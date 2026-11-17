// One system in a COP release diff: a checkbox, what it is, and its field changes.
import type { ReactElement } from "react";
import type { DiffChange, DiffRow } from "../data";
import { BandDot } from "../systems/BandDot";
import { editedOf, FIELD_LABEL, LAYER_LABEL, previousOf, releasedOf, showValue } from "./importLabels";

export interface DiffItemProps {
  r: DiffRow;
  checked: boolean;
  onToggle: (on: boolean) => void;
}

/** A diff row with its checkbox; changed rows list each field's old and new value. */
export function DiffItem({ r, checked, onToggle }: DiffItemProps): ReactElement {
  return (
    <li className="cop-row">
      <label className="check" style={{ alignItems: "flex-start" }}>
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => onToggle(e.target.checked)}
          style={{ marginTop: 3 }}
        />
        <span className="col" style={{ gap: 2, minWidth: 0 }}>
          <DiffItemHead r={r} />
          {r.identifiers.length > 0 && (
            <span className="mono small muted ellipsis">
              {r.identifiers
                .filter((i) => i.value !== r.label)
                .map((i) => i.value)
                .join(" · ")}
            </span>
          )}
          {r.status === "new" && r.matches_system && (
            <span className="small">Links to your system {r.matches_system.label}</span>
          )}
          {!!r.changes?.length && <ChangeList changes={r.changes} />}
        </span>
      </label>
    </li>
  );
}

/** The system's band, name, layer (unless baseline), subnet, and zone. */
function DiffItemHead({ r }: { r: DiffRow }): ReactElement {
  return (
    <span className="row-wrap" style={{ gap: 6 }}>
      <BandDot band={r.band} />
      <b>{r.label}</b>
      {r.layer && r.layer !== "baseline" && (
        <span className="badge badge-outline">{LAYER_LABEL[r.layer] || r.layer}</span>
      )}
      {r.subnet && <span className="mono small muted">{r.subnet}</span>}
      {r.zone && <span className="badge">{r.zone}</span>}
    </span>
  );
}

function ChangeList({ changes }: { changes: DiffChange[] }): ReactElement {
  return (
    <ul className="cop-changes">
      {changes.map((c) => (
        <li key={c.field} className="small">
          <span className="muted">{FIELD_LABEL[c.field] || c.field}:</span> {showValue(previousOf(c))} →{" "}
          <b>{showValue(releasedOf(c))}</b>
          {editedOf(c) && (
            <span
              className="badge badge-warn"
              title="Your team changed this field; the import keeps your value unless you choose to overwrite it"
            >
              your edit “{showValue(c.local)}” is kept
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}
