// The system panel (the system hub): a right-side drawer over any workspace page, opened with
// `?system=<id>` or through useSystemPanel(). Identity, identifiers, aliases, merge / split,
// runs-on, and every investigation, event, and TTP report that touches the system.
import { useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import { useSearchParams, type SetURLSearchParams } from "react-router-dom";
import "@shared/map/map.css";
import { SystemPanelContext, type SystemPanelApi, type SystemSeed } from "./context";
import { NewSystemDrawer } from "./NewSystemDrawer";
import { SystemDrawer } from "./SystemDrawer";

/** The search parameter that holds the open system's id. */
const SYSTEM_PARAM = "system";

export interface SystemPanelProviderProps {
  wsId: string;
  children: ReactNode;
}

/** The panel's API over the URL (`?system=`) and the "new system" seed. */
function panelApi(setParams: () => SetURLSearchParams, setSeed: (s: SystemSeed | null) => void): SystemPanelApi {
  const setSystem = (id: string | null) => {
    setParams()(
      (p) => {
        const n = new URLSearchParams(p);
        if (id) n.set(SYSTEM_PARAM, id);
        else n.delete(SYSTEM_PARAM);
        return n;
      },
      { replace: true },
    );
  };
  return {
    open: (id) => {
      setSeed(null);
      setSystem(id);
    },
    close: () => {
      setSeed(null);
      setSystem(null);
    },
    create: (s) => {
      setSystem(null);
      setSeed(s ?? {});
    },
  };
}

/** Provides the panel to everything under the workspace layout and renders the drawer. The
 * open system lives in the URL (`?system=`) so it survives reloads and can be linked. */
export function SystemPanelProvider({ wsId, children }: SystemPanelProviderProps): ReactElement {
  const [params, setParams] = useSearchParams();
  const openId = params.get(SYSTEM_PARAM);
  // each "new system" opening is numbered: one started while another is open starts its form afresh
  const [seed, setNumberedSeed] = useState<{ n: number; seed: SystemSeed } | null>(null);
  const setRef = useRef(setParams);
  setRef.current = setParams;
  const panel = useMemo(
    () =>
      panelApi(
        () => setRef.current,
        (s) => setNumberedSeed((cur) => (s ? { n: (cur?.n ?? 0) + 1, seed: s } : null)),
      ),
    [],
  );
  return (
    <SystemPanelContext.Provider value={panel}>
      {children}
      <OpenDrawer wsId={wsId} openId={openId} seed={seed} onCloseNew={() => setNumberedSeed(null)} />
    </SystemPanelContext.Provider>
  );
}

/** The open system's drawer, or the "new system" drawer, or nothing. */
function OpenDrawer({
  wsId,
  openId,
  seed,
  onCloseNew,
}: {
  wsId: string;
  openId: string | null;
  seed: { n: number; seed: SystemSeed } | null;
  onCloseNew: () => void;
}): ReactElement | null {
  if (openId) return <SystemDrawer key={openId} wsId={wsId} id={openId} />;
  if (seed) return <NewSystemDrawer key={seed.n} wsId={wsId} seed={seed.seed} onClose={onCloseNew} />;
  return null;
}
