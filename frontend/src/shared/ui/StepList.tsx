import { useState, type ReactElement } from "react";
import { Check, ChevronDown } from "lucide-react";
import { cx } from "./cx";

/** Where a step stands: saved, put off, open now, or not reached yet. */
export type StepState = "done" | "skipped" | "current" | "todo";

/** One step in a guided task. */
export interface StepItem<T extends string = string> {
  id: T;
  title: string;
  state: StepState;
}

export interface StepListProps<T extends string> {
  steps: readonly StepItem<T>[];
  /** What the list is, for screen readers ("Setup steps"). */
  label: string;
  /** `side`: a list down the side of the page that folds into one line at narrow widths; `bar`: a short row of
   * steps across the top of a card. */
  layout?: "side" | "bar";
  /** Go to a step; without it the steps are only shown. */
  onPick?: (id: T) => void;
}

/** What a step's state says in words, so colour is never the only signal. */
const STATE_WORDS: Readonly<Record<StepState, string>> = {
  done: "Done",
  skipped: "Skipped",
  current: "Current step",
  todo: "Not done yet",
};

/** The number or tick at the start of a step. */
function Marker({ n, state }: { n: number; state: StepState }): ReactElement {
  return (
    <span className="step-mark" aria-hidden>
      {state === "done" ? <Check size={13} strokeWidth={3} /> : n}
    </span>
  );
}

interface StepRowProps<T extends string> {
  step: StepItem<T>;
  n: number;
  onPick?: (id: T) => void;
}

/** One step: a button that opens it when the list can move between steps, else its marker and title. Either way
 * a screen reader hears the step's state: the button's name says it, and a step that is only shown has it in words. */
function StepRow<T extends string>({ step, n, onPick }: StepRowProps<T>): ReactElement {
  const words = STATE_WORDS[step.state];
  const body = (
    <>
      <Marker n={n} state={step.state} />
      <span className="step-words">
        <span className="step-title">{step.title}</span>
        {step.state === "skipped" && <span className="step-note">Skipped</span>}
        {!onPick && <span className="sr-only">({words})</span>}
      </span>
    </>
  );
  const current = step.state === "current" ? "step" : undefined;
  return (
    <li className={cx("step", `step-${step.state}`)}>
      {onPick ? (
        <button
          type="button"
          className="step-btn"
          aria-current={current}
          aria-label={`${step.title}, ${words}`}
          onClick={() => onPick(step.id)}
        >
          {body}
        </button>
      ) : (
        <span className="step-btn" aria-current={current}>
          {body}
        </span>
      )}
    </li>
  );
}

/**
 * The steps of a guided task and where each stands: done (a tick), skipped (said in words), the current one, and
 * those still to come. Down the side of a page (`side`), it folds at narrow widths into one line that names the
 * current step and opens the list; across a card (`bar`), it is a short row.
 */
export function StepList<T extends string>({ steps, label, layout = "side", onPick }: StepListProps<T>): ReactElement {
  const [open, setOpen] = useState(false);
  const at = steps.findIndex((s) => s.state === "current");
  const current = steps[at];
  const pick = onPick
    ? (id: T): void => {
        setOpen(false);
        onPick(id);
      }
    : undefined;
  return (
    <nav className={cx("steps", `steps-${layout}`)} aria-label={label}>
      {layout === "side" && current && (
        <button type="button" className="steps-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="steps-toggle-count">
            Step {at + 1} of {steps.length}
          </span>
          <span className="steps-toggle-title">{current.title}</span>
          <ChevronDown size={15} aria-hidden className="steps-toggle-icon" />
        </button>
      )}
      <ol className={cx("steps-list", open && "open")}>
        {steps.map((s, i) => (
          <StepRow key={s.id} step={s} n={i + 1} onPick={pick} />
        ))}
      </ol>
    </nav>
  );
}
