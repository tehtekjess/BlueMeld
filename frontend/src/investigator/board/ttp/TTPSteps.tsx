// The TTP report step by step: a stepper with each step's open gaps, one step of the form at a time, and
// Back and Next (Check and Submit on the last step). A move to another step first waits for the saves in
// flight, so each step shows what was saved in the one before.
import { useEffect, useRef, type ReactElement, type ReactNode } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { Button } from "@shared/ui/Button";
import { Term } from "@shared/ui/Term";
import type { Gap, Labels, LiveGap, TTPReport } from "@shared/types";
import { TemplateSummary } from "../../TemplateSummary";
import { useBoardCtx } from "../ctx";
import { focusField } from "./gapRows";
import { GapsBlock } from "./GapsBlock";
import { StepNav } from "./StepNav";
import { neighbours, openGapsByStep, shownStep, STEP_TITLE, stepOfGap, stepsOf, type StepKey } from "./steps";
import { SubmitButtons } from "./SubmitButtons";
import { TTPForm } from "./TTPForm";
import type { DrawerActions } from "./useDrawerActions";
import type { ReportSteps, StepFocus } from "./useReportLayout";

/** What each step is for, in a line; its glossary words explain themselves on hover and focus. */
const STEP_HINT: Readonly<Record<StepKey, (l: Labels) => ReactNode>> = {
  technique: () => (
    <>
      Which ATT&CK <Term id="technique">technique</Term> this is. Its template sets what the report needs.
    </>
  ),
  what: () => "What happened, in your own words, and when.",
  where: () => (
    <>
      The <Term id="system">systems</Term> involved: where it came from, where it landed, and what else it touched.
    </>
  ),
  proof: () => (
    <>
      What shows it happened: <Term id="observable">observables</Term>, and the board&apos;s{" "}
      <Term id="event">events</Term> and <Term id="evidence">evidence</Term>.
    </>
  ),
  details: () => "The facts this technique's template asks for.",
  who: () => "Who you think did it, and how sure you are of the report.",
  check: (l) => (
    <>
      Write the summary for {l.management || "Management"}, fill or <Term id="waiver">waive</Term> what is left, then
      submit to the <Term id="intel_cell">{l.intel_cell || "Intel cell"}</Term>.
    </>
  ),
};

/** What a report on the technique needs: its template as a checklist. */
function TechniqueNeeds({ t }: { t: TTPReport }): ReactElement | null {
  if (!t.attack_id) return null;
  return (
    <section className="tf-sec">
      <div className="tf-label">What a report on {t.attack_id} needs</div>
      <TemplateSummary tpl={{ attack_id: t.attack_id, chain: [], tactics: t.tactics, fields: t.fields }} />
    </section>
  );
}

interface StepFootProps {
  prev: StepKey | null;
  next: StepKey | null;
  actions: DrawerActions;
  onGo: (s: StepKey) => void;
}

/** Back, and Next or (on the last step) Check and Submit. */
function StepFoot({ prev, next, actions, onGo }: StepFootProps): ReactElement {
  return (
    <div className="step-foot">
      {prev && (
        <Button icon={<ArrowLeft size={14} />} onClick={() => onGo(prev)}>
          Back
        </Button>
      )}
      <span className="spacer" />
      {next ? (
        <Button variant="primary" onClick={() => onGo(next)}>
          Next: {STEP_TITLE[next]} <ArrowRight size={14} />
        </Button>
      ) : (
        <SubmitButtons actions={actions} />
      )}
    </div>
  );
}

/** Put the focus where the step's move asked, once the step shows. */
function applyFocus(f: StepFocus, root: HTMLElement | null, title: HTMLElement | null): void {
  switch (f.kind) {
    case "title":
      root?.scrollIntoView({ block: "start", behavior: "smooth" });
      title?.focus({ preventScroll: true });
      return;
    case "gap":
      focusField(f.gap);
      return;
    case "gaps":
      root?.querySelector(".tf-gaps")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      return;
  }
}

export interface TTPStepsProps {
  t: TTPReport;
  actions: DrawerActions;
  steps: ReportSteps;
}

/** The editable report one step at a time, in place of the full form (the drawer's Steps view). */
export function TTPSteps({ t, actions, steps }: TTPStepsProps): ReactElement {
  const b = useBoardCtx();
  const root = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const list = stepsOf(t);
  const step = shownStep(steps.step, list);
  const { prev, next } = neighbours(step, list);
  const { focus, focusDone } = steps;

  useEffect(() => {
    if (!focus) return;
    applyFocus(focus, root.current, title.current);
    focusDone();
  }, [focus, focusDone]);

  const go = async (s: StepKey, f?: StepFocus): Promise<void> => {
    await actions.settle();
    steps.show(s, f);
  };
  const handleGap = (g: LiveGap | Gap): void => {
    const s = stepOfGap(g, t.fields);
    if (s === step) focusField(g);
    else void go(s, { kind: "gap", gap: g });
  };
  return (
    <div className="ttp-steps" ref={root}>
      <StepNav steps={list} current={step} open={openGapsByStep(t)} onGo={(s) => void go(s)} />
      <div>
        <h3 className="step-title" ref={title} tabIndex={-1}>
          {STEP_TITLE[step]}
        </h3>
        <div className="muted small">{STEP_HINT[step](b.labels)}</div>
      </div>
      <TTPForm t={t} track={actions.track} step={step} />
      {step === "technique" && <TechniqueNeeds t={t} />}
      {step === "check" && (
        <GapsBlock t={t} blockers={actions.blockers} onCheck={() => void actions.check()} onGap={handleGap} />
      )}
      <StepFoot prev={prev} next={next} actions={actions} onGo={(s) => void go(s, { kind: "title" })} />
    </div>
  );
}
