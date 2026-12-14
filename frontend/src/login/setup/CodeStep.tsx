import type { ReactElement } from "react";
import { Callout } from "@shared/ui/Callout";
import { CopyLine } from "@shared/ui/CopyLine";
import { Field } from "@shared/ui/Field";
import { RefusalNotice } from "./RefusalNotice";
import { CODE_MAX_LENGTH, CODE_PLACEHOLDER, formatCode } from "./setupForm";
import type { SetupFlow } from "./useSetup";

/** The command that shows BlueMeld's log, where it wrote the code. */
const LOG_COMMAND = "docker compose logs app";

interface CodeStepProps {
  flow: SetupFlow;
  /** The page came over plain HTTP from another machine. */
  plainHttp: boolean;
}

/** Step 1: where to find the one-time code, and the box to type it in. */
export function CodeStep({ flow, plainHttp }: CodeStepProps): ReactElement {
  return (
    <>
      {plainHttp && (
        <Callout tone="warn" role="alert">
          This page came over plain HTTP from another machine, so the password you choose in step 3 would cross the
          network unencrypted. Open BlueMeld over HTTPS to set it up, or through an SSH tunnel from your computer:{" "}
          <span className="mono">ssh -L 8000:localhost:8000 &lt;the server&gt;</span>, then http://localhost:8000 (with
          your BLUEMELD_PORT in place of 8000).
        </Callout>
      )}
      <div className="setup-how">
        <p>On the server, in the folder that holds BlueMeld&apos;s docker-compose.yml, show its log:</p>
        <CopyLine text={LOG_COMMAND} label="Copy" />
        <p className="small muted">
          Look for the line with <strong>Setup code</strong>. The code works once, for 24 hours after it was made;{" "}
          <code>docker compose exec app bluemeld setup-code</code> prints a new one.
        </p>
      </div>
      <Field label="Setup code" hint="Three groups of four letters and digits; the hyphens are optional.">
        <input
          className="input mono setup-code"
          value={flow.draft.code}
          onChange={(e) => flow.set("code", formatCode(e.target.value))}
          placeholder={CODE_PLACEHOLDER}
          maxLength={CODE_MAX_LENGTH}
          autoComplete="one-time-code"
          autoCapitalize="characters"
          spellCheck={false}
          autoFocus
          aria-invalid={flow.refusal ? true : undefined}
        />
      </Field>
      <RefusalNotice refusal={flow.refusal} />
    </>
  );
}
