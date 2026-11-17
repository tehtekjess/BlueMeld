import type { ReactElement } from "react";
import { useLabels } from "@shared/auth";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Field } from "@shared/ui/Field";
import type { VersionDraft } from "@shared/types";
import { TlpSelect } from "../common/TlpSelect";
import type { DraftEdits } from "./draftEdits";
import type { VersionEditorState } from "./useVersionEditor";

interface DraftTextSectionProps {
  d: VersionDraft;
  edits: DraftEdits;
  setEdit: VersionEditorState["setEdit"];
  ro: boolean;
}

/** The text for Management, the TLP marking and the change note. */
export function DraftTextSection({ d, edits, setEdit, ro }: DraftTextSectionProps): ReactElement {
  const labels = useLabels();
  return (
    <section className="panel panel-pad col" style={{ gap: 12 }}>
      <Field
        label={`Text for ${labels.management}`}
        hint="What happened, where, and why it matters, in plain language. No indicator values."
      >
        <AutoTextarea
          value={edits.text}
          onChange={(e) => setEdit("text", e.target.value)}
          minRows={4}
          maxRows={16}
          disabled={ro}
        />
      </Field>
      <div className="ve-row">
        <Field label="TLP marking">
          <TlpSelect value={edits.tlp} onChange={(v) => setEdit("tlp", v)} disabled={ro} />
        </Field>
        <Field
          label="Change note"
          hint={
            d.next_number === 1
              ? "For v1, a short note such as 'Initial report.'"
              : `What changed since v${d.previous?.number ?? d.next_number - 1}`
          }
        >
          <input
            className="input"
            value={edits.note}
            onChange={(e) => setEdit("note", e.target.value)}
            placeholder="What this version adds or corrects"
            disabled={ro}
          />
        </Field>
      </div>
    </section>
  );
}
