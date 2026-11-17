import type { ReactElement } from "react";

/** One radio choice with a plain-language explanation under its label. */
export interface Choice {
  value: string;
  label: string;
  hint: string;
}

interface ChoiceListProps {
  /** The radio group's name, and its accessible label. */
  name: string;
  label: string;
  choices: Choice[];
  value: string;
  onChange: (value: string) => void;
}

/** Radio choices, each with an explanation, for settings where the difference needs a sentence. */
export function ChoiceList({ name, label, choices, value, onChange }: ChoiceListProps): ReactElement {
  return (
    <div className="choice-list" role="radiogroup" aria-label={label}>
      {choices.map((c) => (
        <label key={c.value} className="choice">
          <input type="radio" name={name} checked={value === c.value} onChange={() => onChange(c.value)} />
          <span>
            <span className="t-label">{c.label}</span>
            <span className="t-hint">{c.hint}</span>
          </span>
        </label>
      ))}
    </div>
  );
}
