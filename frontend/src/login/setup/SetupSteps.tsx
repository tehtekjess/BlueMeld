import type { ReactElement } from "react";
import { fmtTime } from "@shared/format";
import { StepButtons } from "@shared/ui/StepButtons";
import { StepList, type StepState } from "@shared/ui/StepList";
import { StepPanel } from "@shared/ui/StepPanel";
import { AdminStep } from "./AdminStep";
import { OrgStep } from "./OrgStep";
import { SetupCard } from "./SetupCard";
import { SetupDone } from "./SetupDone";
import { SETUP_STEPS, useSetup, type SetupFlow, type SetupStep } from "./useSetup";

/** Each step's name in the row of steps, its title, and what it is for. */
const STEPS: Readonly<Record<SetupStep, { short: string; title: string; intro: string }>> = {
  org: {
    short: "Organization",
    title: "Your organization",
    intro: "Name the organization your teams will work in, and say what it is for. Admin can rename it later.",
  },
  admin: {
    short: "First admin",
    title: "You, the first administrator",
    intro:
      "You sign in with this email and password. Once BlueMeld is set up, you add your teams, the other administrators and everyone else in Admin.",
  },
};

/** A step's state in the row: done before the open one, the open one, or still to come. */
function stateOf(i: number, at: number): StepState {
  if (i < at) return "done";
  return i === at ? "current" : "todo";
}

interface SetupStepsProps {
  /** The page came over plain HTTP from another machine: the first step warns. */
  plainHttp: boolean;
  /** When the setup closes. */
  closesAt: string | null;
}

/** The setup's steps while it is open: the organization, then its first admin, then on to Admin, signed in. */
export function SetupSteps({ plainHttp, closesAt }: SetupStepsProps): ReactElement {
  const flow = useSetup();
  if (flow.stage === "done") return <SetupDone name={flow.draft.name} />;
  const step = flow.stage;
  const at = SETUP_STEPS.indexOf(step);
  return (
    <SetupCard
      title="Set up BlueMeld"
      lead={`Two steps make your organization and its first administrator. The setup is open until ${fmtTime(closesAt, { date: false })}.`}
    >
      <StepList
        layout="bar"
        label="Setup steps"
        steps={SETUP_STEPS.map((s, i) => ({ id: s, title: STEPS[s].short, state: stateOf(i, at) }))}
      />
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void flow.next();
        }}
      >
        <StepPanel
          n={at + 1}
          of={SETUP_STEPS.length}
          title={STEPS[step].title}
          intro={STEPS[step].intro}
          footer={<Buttons flow={flow} at={at} />}
        >
          {step === "org" ? <OrgStep flow={flow} plainHttp={plainHttp} /> : <AdminStep flow={flow} />}
        </StepPanel>
      </form>
    </SetupCard>
  );
}

/** The primary button's words: Next, then Create on the last step, and what is happening while it does. */
function nextLabel(last: boolean, busy: boolean): string {
  if (!last) return "Next";
  return busy ? "Creating the organization" : "Create organization";
}

/** Back (after the first step), and Next, or Create on the last. */
function Buttons({ flow, at }: { flow: SetupFlow; at: number }): ReactElement {
  const last = at === SETUP_STEPS.length - 1;
  return (
    <StepButtons
      onBack={at > 0 ? flow.back : undefined}
      nextLabel={nextLabel(last, flow.busy)}
      busy={flow.busy}
      arrow={!last}
    />
  );
}
