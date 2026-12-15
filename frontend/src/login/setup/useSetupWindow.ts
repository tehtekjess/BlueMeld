// Whether the first-run setup is open, and until when (`GET /v1/setup`): loaded when the page opens, and again when
// the person asks, after a restart has opened a closed setup.
import { useEffect, useState } from "react";
import { setupState, type SetupState } from "./setupServer";

export interface SetupWindowLoad {
  /** The server's last answer; null until the first one comes. */
  state: SetupState | null;
  /** Why the last load failed; null while it loads, or once it has loaded. */
  error: unknown;
  /** A load is under way. */
  loading: boolean;
  /** Ask the server again. */
  reload: () => void;
}

/** The setup's window, from the server. */
export function useSetupWindow(): SetupWindowLoad {
  const [state, setState] = useState<SetupState | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    let current = true;
    setupState().then(
      (s) => {
        if (!current) return;
        setState(s);
        setLoading(false);
      },
      (e: unknown) => {
        if (!current) return;
        setError(e);
        setLoading(false);
      },
    );
    return () => {
      current = false;
    };
  }, [asked]);
  const reload = (): void => {
    setError(null);
    setLoading(true);
    setAsked((n) => n + 1);
  };
  return { state, error, loading, reload };
}
