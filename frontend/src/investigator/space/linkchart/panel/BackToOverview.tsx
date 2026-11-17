import type { ReactElement } from "react";

/** The "← Overview" link at the top of a details panel. */
export function BackToOverview({ onBack }: { onBack: () => void }): ReactElement {
  return (
    <button type="button" className="lc-back" onClick={onBack}>
      ← Overview
    </button>
  );
}
