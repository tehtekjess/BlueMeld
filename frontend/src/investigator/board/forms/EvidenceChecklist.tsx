// Pick the evidence behind an event or an action request.
import type { ReactElement, ReactNode } from "react";
import { Field, useFieldLabelId } from "@shared/ui/Field";
import { QueryState, queryFailed, type QueryLike } from "@shared/ui/QueryState";
import type { Evidence } from "@shared/types";

/** How much of a text item names it when it has no caption or file name. */
const TEXT_PREVIEW_CHARS = 60;

export interface EvidenceChecklistProps {
  /** The board's evidence, in upload order (an item's number is its place in this list). */
  evidence: Evidence[];
  selected: string[];
  onChange: (ids: string[]) => void;
  /** Name an item by its id when it has no caption, file name, or text. */
  fallbackToId?: boolean;
}

/** The checkboxes as one group, named by the Field's label. */
function LabelledGroup({ className, children }: { className: string; children: ReactNode }): ReactElement {
  return (
    <div className={className} role="group" aria-labelledby={useFieldLabelId()}>
      {children}
    </div>
  );
}

/** One checkbox per live (not tombstoned) evidence item, as "E3 caption"; nothing when there is
 * no live evidence. */
export function EvidenceChecklist({
  evidence,
  selected,
  onChange,
  fallbackToId,
}: EvidenceChecklistProps): ReactElement | null {
  const live = evidence.filter((e) => !e.tombstoned);
  if (!live.length) return null;
  const index = new Map(evidence.map((e, i) => [e.id, i + 1]));
  const toggle = (id: string, on: boolean): void => onChange(on ? [...selected, id] : selected.filter((x) => x !== id));
  return (
    <div className="span-2">
      <Field label="Evidence">
        <LabelledGroup className="ev-pick">
          {live.map((e) => (
            <label key={e.id} className="check small">
              <input
                type="checkbox"
                checked={selected.includes(e.id)}
                onChange={(x) => toggle(e.id, x.target.checked)}
              />
              <span className="ev-ref">E{index.get(e.id)}</span>{" "}
              {e.caption || e.filename || (e.text || "").slice(0, TEXT_PREVIEW_CHARS) || (fallbackToId ? e.id : "")}
            </label>
          ))}
        </LabelledGroup>
      </Field>
    </div>
  );
}

export interface EvidenceFieldProps extends Omit<EvidenceChecklistProps, "evidence"> {
  /** The board's evidence query. */
  evidence: QueryLike<Evidence[]>;
}

/** The evidence checklist once the board's evidence has loaded; why it failed to load in its place, with
 * Try again, so a failure doesn't read as "no evidence". */
export function EvidenceField({ evidence, ...props }: EvidenceFieldProps): ReactElement | null {
  if (queryFailed(evidence))
    return (
      <div className="span-2">
        <Field label="Evidence">
          <QueryState query={evidence} errorTitle="Could not load the evidence" />
        </Field>
      </div>
    );
  return <EvidenceChecklist evidence={evidence.data ?? []} {...props} />;
}
