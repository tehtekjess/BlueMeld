// What the last bulk accept on the dashboard skipped. The dashboard shows it above every group, because a
// skipped report usually leaves the group it was picked from (someone else decided it), and the group with it.
import { createContext } from "react";

/** A version the server did not accept, and why; named by the key it had when it was picked. */
export interface Skipped {
  id: string;
  key: string;
  reason: string;
}

/** Report what a bulk accept skipped (an empty list clears the notice). */
export const SkippedReport = createContext<(skipped: Skipped[]) => void>(() => undefined);
