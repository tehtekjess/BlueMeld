// The what's-next strip under the board's header: the five steps of a hunt (collect, tag, timeline,
// report, submit), which are done, and one button for the next (SPEC Part 9). It shows for the team on
// a draft or open board unless an admin hid it (`settings.next_steps`), and collapses to one line.
import { useCallback, useState, type ReactElement, type ReactNode } from "react";
import { Check, ChevronDown, ChevronRight, Circle, CircleDot } from "lucide-react";
import { Button } from "@shared/ui/Button";
import { Term } from "@shared/ui/Term";
import type { BoardHeader, Card, Labels } from "@shared/types";
import { useEvents, useEvidence, useObservables, useTTPReports } from "../../data";
import { canEdit, useBoardCtx } from "../ctx";
import type { ModalState } from "./modalState";
import { nextSteps, untaggedValues, type NextAction, type StepKey, type StepState } from "./huntSteps";
import "../styles/board-next-steps.css";

/** Remembers whether this browser keeps the strip collapsed. */
const OPEN_KEY = "bluemeld.board.nextSteps";
const COLLAPSED = "collapsed";
const EXPANDED = "open";
/** Board statuses the team still works on. */
const WORKING_STATUSES: readonly string[] = ["draft", "open"];

const STEP_LABELS: Readonly<Record<StepKey, string>> = {
  collect: "Collect",
  tag: "Tag",
  timeline: "Timeline",
  report: "Report",
  submit: "Submit",
};
const STATE_TEXT: Readonly<Record<StepState, string>> = { done: "done", current: "next", todo: "to do" };

export interface NextStepsProps {
  b: BoardHeader;
  /** The board's cards as the page loaded them (undefined while they load). The strip doesn't load them
   * again: a second reader of a failed load would load it again, and the stream's error would flicker. */
  cards: readonly Card[] | undefined;
  /** Open one of the board's dialogs. */
  onModal: (m: ModalState) => void;
  /** Set the hypothesis (or read it, for someone who can't post). */
  onHypothesis: () => void;
}

/** The strip, for the team on a board they work on, unless the organization hides it. */
export function NextSteps(props: NextStepsProps): ReactElement | null {
  const { b } = props;
  if (!b.settings.next_steps || !canEdit({ perms: b.permissions })) return null;
  if (!WORKING_STATUSES.includes(b.investigation.raw_status)) return null;
  return <Strip {...props} />;
}

function storedOpen(): boolean {
  try {
    return localStorage.getItem(OPEN_KEY) !== COLLAPSED;
  } catch {
    return true;
  }
}

/** Whether the strip is open, remembered in local storage when it can be. */
function useStripOpen(): [boolean, (open: boolean) => void] {
  const [open, setOpenState] = useState(storedOpen);
  const setOpen = useCallback((next: boolean) => {
    setOpenState(next);
    try {
      localStorage.setItem(OPEN_KEY, next ? EXPANDED : COLLAPSED);
    } catch {
      /* a convenience only */
    }
  }, []);
  return [open, setOpen];
}

/** What is on the board, from the queries the board's tabs already load. Null until they all have:
 * the strip is a guide, and each tab shows its own load error. */
function useBoardWork(b: BoardHeader, cards: readonly Card[] | undefined) {
  const id = b.investigation.id;
  const events = useEvents(id).data;
  const evidence = useEvidence(id).data;
  const observables = useObservables(id).data;
  const reports = useTTPReports(id).data;
  if (!cards || !events || !evidence || !observables || !reports) return null;
  return nextSteps({
    evidence: evidence.filter((e) => !e.tombstoned).length,
    tagged: observables.length,
    untagged: untaggedValues(cards),
    events: events.length,
    reports,
    hypothesis: !!b.hypothesis,
    managementSummary: b.investigation.management_summary,
  });
}

function Strip({ b, cards, onModal, onHypothesis }: NextStepsProps): ReactElement | null {
  const [open, setOpen] = useStripOpen();
  const work = useBoardWork(b, cards);
  if (!work) return null;
  const current = work.steps.findIndex((s) => s.state === "current");
  const step = work.steps[current];
  const where = step ? `${STEP_LABELS[step.key]} (step ${current + 1} of ${work.steps.length})` : "every step is done";
  return (
    <section className="next-steps" aria-label="What's next">
      <button type="button" className="next-steps-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        <span className="next-steps-title">What&apos;s next</span>
        {!open && <span className="next-steps-where">: {where}</span>}
      </button>
      {open && (
        <div className="next-steps-body">
          <ol className="next-steps-list">
            {work.steps.map((s) => (
              <li key={s.key} className={`next-step next-step-${s.state}`} aria-current={stepCurrent(s.state)}>
                <StepIcon state={s.state} />
                {STEP_LABELS[s.key]}
                <span className="sr-only"> ({STATE_TEXT[s.state]})</span>
              </li>
            ))}
          </ol>
          <p className="next-steps-reason">{reason(work.next, b.labels)}</p>
          <div className="next-steps-actions">
            <ActionButtons next={work.next} onModal={onModal} />
            {work.extras.map((x) =>
              x.kind === "hypothesis" ? (
                <Button key={x.kind} size="sm" variant="ghost" onClick={onHypothesis}>
                  Set your hypothesis
                </Button>
              ) : (
                <SummaryButton key={x.kind} management={b.labels.management} />
              ),
            )}
          </div>
        </div>
      )}
    </section>
  );
}

const stepCurrent = (state: StepState): "step" | undefined => (state === "current" ? "step" : undefined);

function StepIcon({ state }: { state: StepState }): ReactElement {
  if (state === "done") return <Check className="next-step-tick" size={13} aria-hidden />;
  if (state === "current") return <CircleDot size={13} aria-hidden />;
  return <Circle size={13} aria-hidden />;
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

function tagReason(untagged: number): string {
  if (!untagged) return "Tag the values that matter: select one in a card to tag it.";
  return `${plural(untagged, "value on your cards isn't", "values on your cards aren't")} tagged. Select one in a card to tag it.`;
}

function finishReason(key: string, left: number): string {
  return left ? `${key} is still a draft.` : `${key} is ready to check and submit.`;
}

/** One line saying why the next action matters; its glossary words explain themselves on hover and focus. */
function reason(next: NextAction, labels: Labels): ReactNode {
  switch (next.kind) {
    case "findings":
      return (
        <>
          Paste what a search or a tool found: it is kept as <Term id="evidence">evidence</Term>, and you pick the
          values to tag and the events to add.
        </>
      );
    case "tag":
      return tagReason(next.untagged);
    case "events":
      return (
        <>
          Turn the times in your cards into <Term id="event">events</Term>, so the timeline shows what happened when.
        </>
      );
    case "report":
      return (
        <>
          Report a <Term id="technique">technique</Term> you have seen: what happened, where, and the proof.
        </>
      );
    case "answer":
      return `The ${labels.intel_cell || "Intel cell"} returned ${next.report.key} with questions.`;
    case "finish":
      return finishReason(next.report.key, next.left);
    case "done":
      return "Every step is done. Keep adding what you find; the steps follow the board.";
  }
}

/** The next action's buttons: its primary one, with Add an event beside Make events; none to tag, or when
 * every step is done. */
function ActionButtons({ next, onModal }: { next: NextAction; onModal: (m: ModalState) => void }): ReactElement | null {
  const b = useBoardCtx();
  const primary = (label: string, onClick: () => void): ReactElement => (
    <Button size="sm" variant="primary" onClick={onClick}>
      {label}
    </Button>
  );
  switch (next.kind) {
    case "findings":
      return primary("Add findings", () => onModal({ t: "findings" }));
    case "events":
      return (
        <>
          {primary("Make events", () => onModal({ t: "chooseCard" }))}
          <Button size="sm" variant="ghost" onClick={() => b.openEvent()}>
            Add an event
          </Button>
        </>
      );
    case "report":
      return primary("Report a technique", b.reportAsTtp);
    case "answer":
      return primary(`Answer the ${b.labels.intel_cell || "Intel cell"}'s questions on ${next.report.key}`, () =>
        b.openTtp(next.report.id),
      );
    case "finish":
      return primary(finishLabel(next.report.key, next.left), () => b.openTtp(next.report.id));
    case "tag":
    case "done":
      return null;
  }
}

function finishLabel(key: string, left: number): string {
  return left ? `Finish ${key}: ${plural(left, "thing", "things")} left` : `Finish ${key}`;
}

function SummaryButton({ management }: { management: string }): ReactElement {
  const b = useBoardCtx();
  return (
    <Button size="sm" variant="ghost" onClick={() => b.setTab("summary")}>
      Write the summary for {management || "Management"}
    </Button>
  );
}
