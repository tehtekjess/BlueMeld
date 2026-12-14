import type { ReactElement } from "react";
import { ArrowRight } from "lucide-react";
import { DEFAULT_LABELS } from "@shared/labelSets";
import { Logo } from "@shared/Logo";
import { Callout } from "@shared/ui/Callout";
import { AFTER_SETUP_PATH } from "./setupServer";

/** After Create: the organization is made and its admin signed in; Admin comes next. */
export function SetupDone({ name }: { name: string }): ReactElement {
  return (
    <div className="login-card setup-card">
      <div className="setup-head">
        <Logo size={30} />
        <h1>BlueMeld is set up</h1>
      </div>
      <div className="setup-done">
        <Callout tone="ok" role="status">
          {name} is ready, and you are signed in as its administrator.
        </Callout>
        <p>
          Next, in Admin, add your teams and the people who work in them, and make the choices that shape how they work:
          their networks, who confirms IOCs, what {DEFAULT_LABELS.management} sees, AI assistance and retention. Each
          has a choice already made for you, so you can come back to any of them later.
        </p>
        <a className="btn btn-primary btn-lg setup-go" href={AFTER_SETUP_PATH}>
          Continue to Admin
          <ArrowRight size={15} aria-hidden />
        </a>
      </div>
    </div>
  );
}
