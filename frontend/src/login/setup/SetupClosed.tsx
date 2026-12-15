import type { ReactElement } from "react";
import { Button } from "@shared/ui/Button";
import { Callout } from "@shared/ui/Callout";
import { CopyLine } from "@shared/ui/CopyLine";
import { SetupCard } from "./SetupCard";
import { RESTART_COMMAND } from "./setupServer";

interface SetupClosedProps {
  /** How long each start keeps the setup open. */
  minutes: number;
  /** Ask the server again, once BlueMeld has restarted. */
  onCheck: () => void;
  /** A check is under way. */
  checking: boolean;
}

/** The setup once its window has passed: why it closed, and how to open it again. */
export function SetupClosed({ minutes, onCheck, checking }: SetupClosedProps): ReactElement {
  return (
    <SetupCard title="Set up BlueMeld">
      <div className="setup-closed">
        <Callout tone="warn" role="status">
          The setup is closed. BlueMeld keeps it open for {minutes} minutes after it starts, so that nobody who finds
          the server later can set it up before you.
        </Callout>
        <p>To open it again, restart BlueMeld on the server, in the folder that holds its docker-compose.yml:</p>
        <CopyLine text={RESTART_COMMAND} label="Copy" />
        <p className="small muted">Then come back here within {minutes} minutes.</p>
        <Button variant="primary" className="setup-go" onClick={onCheck} disabled={checking}>
          {checking ? "Checking" : "Check again"}
        </Button>
      </div>
    </SetupCard>
  );
}
