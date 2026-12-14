import type { ReactElement, ReactNode } from "react";

/** One radio choice with a plain-language explanation under its label. */
export interface Choice<T extends string = string> {
  value: T;
  label: string;
  hint: ReactNode;
}

interface ChoiceListProps<T extends string> {
  /** The radio group's name. */
  name: string;
  /** The radio group's accessible label. */
  label: string;
  choices: readonly Choice<T>[];
  value: T;
  onChange: (value: T) => void;
}

/** Radio choices, each with an explanation, for settings where the difference needs a sentence (the organization's
 * settings, the first-run setup). */
export function ChoiceList<T extends string>({
  name,
  label,
  choices,
  value,
  onChange,
}: ChoiceListProps<T>): ReactElement {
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
