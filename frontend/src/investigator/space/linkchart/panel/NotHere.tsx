import type { ReactElement } from "react";
import { BackToOverview } from "./BackToOverview";

/** What a details panel shows when its item isn't on the chart at this date or in this view. */
export function NotHere({ onBack }: { onBack: () => void }): ReactElement {
  return (
    <>
      <BackToOverview onBack={onBack} />
      <div className="small muted">That isn't on the chart at this date or in this view.</div>
    </>
  );
}
