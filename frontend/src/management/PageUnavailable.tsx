import type { ReactElement, ReactNode } from "react";
import { LoadError } from "@shared/ui/LoadError";
import { BackLink } from "./BackLink";
import { isNotFound } from "./data";

interface PageUnavailableProps {
  backTo: string;
  backLabel: string;
  error: unknown;
  /** Title of the load error shown when the load failed for a reason other than "not found". */
  errorTitle: string;
  onRetry: () => void;
  /** What to show when the server says the item is not found or not visible (an `Empty`). */
  children: ReactNode;
}

/** A detail page whose item could not be shown: a load error with Try again, or "not available"
 * when the server refused it as not found. */
export function PageUnavailable({
  backTo,
  backLabel,
  error,
  errorTitle,
  onRetry,
  children,
}: PageUnavailableProps): ReactElement {
  return (
    <div className="page mg-page">
      <BackLink to={backTo} label={backLabel} />
      {error && !isNotFound(error) ? <LoadError error={error} title={errorTitle} onRetry={onRetry} /> : children}
    </div>
  );
}
