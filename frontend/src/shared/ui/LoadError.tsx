import type { ReactElement } from "react";
import { AlertTriangle } from "lucide-react";
import { errorText } from "../api";
import { Button } from "./Button";

/** What a failed query shows instead of an empty state or an endless spinner. */
export function LoadError({
  error,
  title = "Could not load this",
  onRetry,
}: {
  error: unknown;
  title?: string;
  onRetry?: () => void;
}): ReactElement {
  return (
    <div className="empty" role="alert" data-testid="load-error">
      <AlertTriangle size={20} color="var(--danger)" />
      <div style={{ fontWeight: 600, color: "var(--text-2)" }}>{title}</div>
      <div className="small" style={{ marginTop: 4 }}>
        {errorText(error)}
      </div>
      {onRetry && (
        <Button size="sm" onClick={onRetry} style={{ marginTop: 8 }}>
          Try again
        </Button>
      )}
    </div>
  );
}
