import type { ReactElement } from "react";
import { Logo } from "@shared/Logo";
import { StepButtons } from "@shared/ui/StepButtons";
import { StepList, type StepState } from "@shared/ui/StepList";
import { StepPanel } from "@shared/ui/StepPanel";
import { AdminStep } from "./AdminStep";
import { CodeStep } from "./CodeStep";
import { OrgStep } from "./OrgStep";
import { SetupDone } from "./SetupDone";
import { SETUP_STEPS, useSetup, type SetupFlow, type SetupStep } from "./useSetup";
import "./setup.css";

/** Each step's name in the row of steps, its title, and what it is for. */
const STEPS: Readonly<Record<SetupStep, { short: string; title: string; intro: string }>> = {
  code: {
    short: "Setup code",
    title: "The setup code",
    intro: "BlueMeld wrote a one-time code to its log when it started. Typing it here shows that you run this server.",
  },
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

interface SetupPageProps {
  /** The page came over plain HTTP from another machine: step 1 warns. */
  plainHttp: boolean;
}

/** "Set up BlueMeld", shown at `/` instead of the sign-in form while the server has no organization: the code, the
 * organization, and its first admin, then on to Admin, signed in. */
export function SetupPage({ plainHttp }: SetupPageProps): ReactElement {
  const flow = useSetup();
  if (flow.stage === "done") return <SetupDone name={flow.draft.name} />;
  const step = flow.stage;
  const at = SETUP_STEPS.indexOf(step);
  return (
    <div className="login-card setup-card">
      <div className="setup-head">
        <Logo size={30} />
        <div>
          <h1>Set up BlueMeld</h1>
          <p className="muted small">Three steps make your organization and its first administrator.</p>
        </div>
      </div>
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
          <StepBody flow={flow} plainHttp={plainHttp} />
        </StepPanel>
      </form>
    </div>
  );
}

/** The open step's fields. */
function StepBody({ flow, plainHttp }: { flow: SetupFlow; plainHttp: boolean }): ReactElement | null {
  switch (flow.stage) {
    case "code":
      return <CodeStep flow={flow} plainHttp={plainHttp} />;
    case "org":
      return <OrgStep flow={flow} />;
    case "admin":
      return <AdminStep flow={flow} />;
    case "done":
      return null;
  }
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
      nextDisabled={!flow.ready}
      arrow={!last}
    />
  );
}
