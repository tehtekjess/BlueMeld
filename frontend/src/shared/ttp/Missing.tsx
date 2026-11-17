import type { ReactElement } from "react";

/** What a report section shows when it has nothing yet. */
export function Missing({ text }: { text?: string }): ReactElement {
  return <div className="muted small">{text || "Nothing yet."}</div>;
}
