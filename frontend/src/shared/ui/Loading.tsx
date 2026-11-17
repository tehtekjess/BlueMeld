import type { ReactElement } from "react";
import { Spinner } from "./Spinner";

/** What a query shows while it loads. */
export function Loading({ label = "Loading…" }: { label?: string }): ReactElement {
  return (
    <div className="row muted" style={{ padding: 24, justifyContent: "center" }}>
      <Spinner /> {label}
    </div>
  );
}
