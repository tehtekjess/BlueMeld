// One of the investigation's own texts (summary, management summary, assessment): an autosaving
// field for the team, the text or a prompt for everyone else.
import type { ReactElement } from "react";
import { api } from "@shared/api";
import { AutoText } from "../common/AutoText";
import { canEdit, useBoardCtx, type BoardApi } from "../ctx";

/** Change the investigation's own fields, then refresh the board. */
export function patchInvestigation(
  b: Pick<BoardApi, "invId" | "changed">,
  body: Record<string, unknown>,
): Promise<void> {
  return api.patch(`/investigations/${b.invId}`, body).then(b.changed);
}

export interface SummaryFieldProps {
  value: string;
  /** The investigation's field the text saves to. */
  field: string;
  /** Shown in the empty field, and to readers when there is no text yet. */
  placeholder: string;
  rows?: number;
}

export function SummaryField({ value, field, placeholder, rows = 3 }: SummaryFieldProps): ReactElement {
  const b = useBoardCtx();
  if (canEdit(b))
    return (
      <AutoText
        value={value}
        onSave={(v) => patchInvestigation(b, { [field]: v })}
        placeholder={placeholder}
        rows={rows}
        ariaLabel={field.replace("_", " ")}
      />
    );
  if (value) return <p className="rtext">{value}</p>;
  return <p className="rsec-prompt">{placeholder}</p>;
}
