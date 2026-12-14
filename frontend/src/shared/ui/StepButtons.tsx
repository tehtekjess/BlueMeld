import type { ReactElement } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { Button } from "./Button";

export interface StepButtonsProps {
  /** Go to the step before; no Back button without it. */
  onBack?: () => void;
  /** Leave this step for later ("Skip for now"); no Skip button without it. */
  onSkip?: () => void;
  /** The step's one primary action: "Next", "Finish", "Create organization". */
  nextLabel: string;
  /** Without it, the primary button submits the form it is in. */
  onNext?: () => void;
  /** The primary action is under way: its button shows a spinner and the others wait. */
  busy?: boolean;
  /** The primary action can't run yet; the step says why beside its fields. */
  nextDisabled?: boolean;
  /** "Next" carries an arrow; "Finish" and "Create" don't. */
  arrow?: boolean;
}

/** A guided step's buttons: Back at the left, then "Skip for now" and the step's primary action at the right. */
export function StepButtons({
  onBack,
  onSkip,
  nextLabel,
  onNext,
  busy,
  nextDisabled,
  arrow = true,
}: StepButtonsProps): ReactElement {
  return (
    <div className="step-buttons">
      {onBack && (
        <Button icon={<ArrowLeft size={15} />} onClick={onBack} disabled={busy}>
          Back
        </Button>
      )}
      <span className="spacer" />
      {onSkip && (
        <Button variant="ghost" onClick={onSkip} disabled={busy}>
          Skip for now
        </Button>
      )}
      <Button
        variant="primary"
        type={onNext ? "button" : "submit"}
        onClick={onNext}
        busy={busy}
        disabled={nextDisabled}
        className="step-next"
      >
        {nextLabel}
        {arrow && !busy && <ArrowRight size={15} aria-hidden />}
      </Button>
    </div>
  );
}
