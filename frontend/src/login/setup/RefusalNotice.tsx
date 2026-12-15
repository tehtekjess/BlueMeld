import type { ReactElement } from "react";
import { HTTP_STATUS } from "@shared/api";
import { Button } from "@shared/ui/Button";
import { Callout } from "@shared/ui/Callout";
import type { Refusal } from "./useSetup";

/** The answers that mean BlueMeld is set up already: 409 to a setup that lost the race to someone else's, and 404
 * from every setup route once the organization exists. */
const SET_UP_ALREADY: ReadonlySet<number> = new Set([HTTP_STATUS.conflict, HTTP_STATUS.notFound]);

/** The server's refusal of the last step, as a sentence. Once BlueMeld is set up (409, or 404 from a setup that is
 * gone), the setup is over: the notice says what to do instead, and offers the sign-in page. Once the setup's window
 * has passed (403), the server's sentence says how to open it again, and what was typed is kept for then. */
export function RefusalNotice({ refusal }: { refusal: Refusal | null }): ReactElement | null {
  if (!refusal) return null;
  if (refusal.status === HTTP_STATUS.forbidden)
    return (
      <Callout tone="danger" role="alert">
        {refusal.text}. What you typed is still here: once BlueMeld has restarted, press Create organization again.
      </Callout>
    );
  if (SET_UP_ALREADY.has(refusal.status))
    return (
      <Callout
        tone="danger"
        role="alert"
        action={
          <Button size="sm" onClick={() => window.location.assign("/")}>
            Go to sign-in
          </Button>
        }
      >
        {refusal.text}. Someone finished the setup while this page was open: sign in with the account they made, or ask
        them for one. Nothing you typed here was saved.
      </Callout>
    );
  return (
    <Callout tone="danger" role="alert">
      {refusal.text}.
    </Callout>
  );
}
