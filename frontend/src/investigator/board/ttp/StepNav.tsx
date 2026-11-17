// The step-by-step TTP report's stepper, on one line: each step's number and open gaps on a track, with
// the current step's name (another's shows while hovered or focused). A click shows a step; the arrow
// keys, Home and End move between the steps.
import { useEffect, useRef, type KeyboardEvent, type ReactElement } from "react";
import { plural } from "@shared/format";
import { STEP_TITLE, type StepKey } from "./steps";

/** Where each key moves the focus, from step `i` of `n`. */
const MOVES: Readonly<Partial<Record<string, (i: number, n: number) => number>>> = {
  ArrowRight: (i, n) => Math.min(i + 1, n - 1),
  ArrowLeft: (i) => Math.max(i - 1, 0),
  Home: () => 0,
  End: (_i, n) => n - 1,
};

function moveFocus(e: KeyboardEvent<HTMLOListElement>): void {
  const move = MOVES[e.key];
  // Alt+← is the board's hop back
  if (!move || e.altKey || e.ctrlKey || e.metaKey) return;
  const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button")];
  const i = buttons.findIndex((x) => x === document.activeElement);
  if (i < 0) return;
  e.preventDefault();
  buttons[move(i, buttons.length)]?.focus();
}

/** "3. Where, 2 items to fill or waive": the step's name, for its tooltip and screen readers. */
function stepName(s: StepKey, n: number, open: number): string {
  const gaps = open ? `, ${plural(open, "item")} to fill or waive` : "";
  return `${n}. ${STEP_TITLE[s]}${gaps}`;
}

/** On a line too narrow for every step, scroll it sideways (only) to show the current step. */
function showCurrent(line: HTMLElement): void {
  const step = line.querySelector('[aria-current="step"]');
  if (!step) return;
  const box = line.getBoundingClientRect();
  const at = step.getBoundingClientRect();
  if (at.left < box.left) line.scrollLeft -= box.left - at.left;
  else if (at.right > box.right) line.scrollLeft += at.right - box.right;
}

export interface StepNavProps {
  steps: readonly StepKey[];
  current: StepKey;
  /** The open gaps (to fill or waive) of each step. */
  open: Readonly<Record<StepKey, number>>;
  onGo: (s: StepKey) => void;
}

/** The stepper: one button per step, the current one marked; a click or Enter shows that step. */
export function StepNav({ steps, current, open, onGo }: StepNavProps): ReactElement {
  const list = useRef<HTMLOListElement | null>(null);
  useEffect(() => {
    if (list.current) showCurrent(list.current);
  }, [current]);
  return (
    <nav aria-label="Report steps">
      <ol className="step-list" ref={list} onKeyDown={moveFocus}>
        {steps.map((s, i) => (
          <li key={s} className="step-item">
            <button
              type="button"
              className="step-btn"
              aria-current={s === current ? "step" : undefined}
              aria-label={stepName(s, i + 1, open[s])}
              title={stepName(s, i + 1, open[s])}
              onClick={() => onGo(s)}
            >
              <span className="step-n">{i + 1}</span>
              <span className="step-name">{STEP_TITLE[s]}</span>
              {open[s] > 0 && <span className="badge badge-warn">{open[s]}</span>}
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}
