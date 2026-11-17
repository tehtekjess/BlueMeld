import type { ReactElement } from "react";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Field } from "@shared/ui/Field";
import { Seg } from "@shared/ui/Seg";
import type { DeconflictDraft } from "./useDeconflict";

type Origin = DeconflictDraft["origin"];

interface NewInvestigationFieldsProps {
  origin: Origin;
  setOrigin: (o: Origin) => void;
  title: string;
  setTitle: (v: string) => void;
  hypothesis: string;
  setHypothesis: (v: string) => void;
  note: string;
  setNote: (v: string) => void;
  /** Enter in the title creates the board. */
  onSubmit: () => void;
}

/** The new investigation's fields: where it started, its title, the hypothesis, and pasted text. */
export function NewInvestigationFields({
  origin,
  setOrigin,
  title,
  setTitle,
  hypothesis,
  setHypothesis,
  note,
  setNote,
  onSubmit,
}: NewInvestigationFieldsProps): ReactElement {
  return (
    <div className="col" style={{ gap: 12 }}>
      <Seg
        value={origin}
        onChange={setOrigin}
        options={[
          { value: "observation", label: "From an observation" },
          { value: "hypothesis", label: "From a hypothesis" },
        ]}
      />
      <Field label="Title">
        <input
          className="input"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={
            origin === "observation"
              ? "e.g. Finance workstation beaconing to an unknown host"
              : "e.g. Hunting for Kerberoasting from workstations"
          }
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.repeat) onSubmit();
          }}
          aria-label="Title"
          autoFocus
        />
      </Field>
      {origin === "hypothesis" && (
        <Field label="Hypothesis" hint="What you think is happening, or what you want to hunt for.">
          <input
            className="input"
            value={hypothesis}
            onChange={(e) => setHypothesis(e.target.value)}
            aria-label="Hypothesis"
          />
        </Field>
      )}
      <Field
        label="Paste what you have (optional)"
        hint="Alert text, log lines, indicators. It becomes the first card; observables are picked out as chips."
      >
        <AutoTextarea
          className="mono"
          minRows={4}
          maxRows={12}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="2026-10-05T14:31:07Z WKS-FIN-07 → 203.0.113.44:443 …"
        />
      </Field>
    </div>
  );
}
