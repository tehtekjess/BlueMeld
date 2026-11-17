// Check and Submit for a TTP report the team can edit here: in the drawer's header, and on the last
// step of the step-by-step report.
import type { ReactElement } from "react";
import { Send, ShieldCheck } from "lucide-react";
import { Button } from "@shared/ui/Button";
import { useBoardCtx } from "../ctx";
import type { DrawerActions } from "./useDrawerActions";

/** Check (stores the gaps so they can be waived) and Submit to the Intel cell; both are disabled while either runs. */
export function SubmitButtons({
  actions,
}: {
  actions: Pick<DrawerActions, "busy" | "check" | "submit">;
}): ReactElement {
  const b = useBoardCtx();
  return (
    <>
      <Button
        size="sm"
        icon={<ShieldCheck size={13} />}
        busy={actions.busy === "check"}
        disabled={actions.busy !== null}
        onClick={actions.check}
        title="Store the gaps so they can be waived"
      >
        Check
      </Button>
      <Button
        size="sm"
        variant="primary"
        icon={<Send size={13} />}
        busy={actions.busy === "submit"}
        disabled={actions.busy !== null}
        onClick={actions.submit}
      >
        Submit to {b.labels.intel_cell || "Intel cell"}
      </Button>
    </>
  );
}
