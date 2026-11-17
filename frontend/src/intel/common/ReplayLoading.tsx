import type { ReactElement } from "react";
import { Button } from "@shared/ui/Button";

interface ReplayLoadingProps {
  /** Why the replay could not be loaded; null while it is still compiling. */
  error: string | null;
  onClose: () => void;
}

/** What a replay overlay shows until its document arrives, or when it fails. */
export function ReplayLoading({ error, onClose }: ReplayLoadingProps): ReactElement {
  return (
    <div className="loading-page col">
      {error ? (
        <div>{error}</div>
      ) : (
        <div className="row">
          <span className="spinner" /> Compiling replay…
        </div>
      )}
      <Button onClick={onClose}>Close</Button>
    </div>
  );
}
