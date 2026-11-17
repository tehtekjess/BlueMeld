// The system panel (hub) opens from anywhere in the workspace: event pills on the board, TTP
// systems, map nodes, observable rows. WorkspaceLayout provides it; callers only open it.
import { createContext, useContext } from "react";

/** What the "new system" form starts with: an identifier (its type and value) and a name. */
export interface SystemSeed {
  type?: string;
  value?: string;
  label?: string;
}

export interface SystemPanelApi {
  /** Open the hub for a system (merged ids resolve to the survivor). */
  open: (systemId: string) => void;
  close: () => void;
  /** Open the "new system" form, optionally prefilled with an identifier. */
  create: (seed?: SystemSeed) => void;
}

/** Outside a workspace there is no panel: opening one does nothing. */
const ignore = (): void => undefined;
const noop: SystemPanelApi = { open: ignore, close: ignore, create: ignore };

/** The panel of the workspace layout this component is in. */
export const SystemPanelContext = createContext<SystemPanelApi>(noop);

/** Open, close, or start a new system in the workspace's system panel. */
export function useSystemPanel(): SystemPanelApi {
  return useContext(SystemPanelContext);
}
