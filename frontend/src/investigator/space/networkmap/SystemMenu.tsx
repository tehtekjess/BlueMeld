import type { ReactElement, RefObject } from "react";
import { Lock, Unlock } from "lucide-react";
import { api } from "@shared/api";
import { toast, toastError } from "@shared/toast";
import type { Band, MapNode } from "@shared/types";
import { useInvalidateSystems } from "../../data";
import { BandDot } from "../../systems/BandDot";
import type { MapMenuState } from "./useMapMenu";

const BANDS: readonly Band[] = ["red", "grey", "blue"];

/** The system menu's state: the system it is for, and where it opens. */
export type SystemMenuState = Extract<MapMenuState, { kind: "system" }>;

interface SystemMenuProps {
  wsId: string;
  menu: SystemMenuState;
  menuRef: RefObject<HTMLDivElement | null>;
  isSelected: boolean;
  onOpen: () => void;
  onToggleSelect: () => void;
  onClose: () => void;
}

/** A system's right-click menu: open it, select it for a merge, or move it to another band. */
export function SystemMenu({
  wsId,
  menu,
  menuRef,
  isSelected,
  onOpen,
  onToggleSelect,
  onClose,
}: SystemMenuProps): ReactElement {
  const invalidateSystems = useInvalidateSystems(wsId);
  const { node } = menu;
  const reclassify = async (n: MapNode, band: Band): Promise<void> => {
    onClose();
    try {
      await api.patch(`/systems/${n.id}`, { band });
      void invalidateSystems();
      toast(
        `${n.label} moved to ${band} space. It stays there when subnets change; right-click it to make it automatic again.`,
      );
    } catch (e) {
      toastError(e);
    }
  };
  /** Back to automatic: the subnets and addresses decide the band again. */
  const unlockBand = async (n: MapNode): Promise<void> => {
    onClose();
    try {
      const s = await api.patch<{ band: Band }>(`/systems/${n.id}`, { band_locked: false });
      void invalidateSystems();
      toast(`${n.label} follows the subnets again: ${s.band} space`);
    } catch (e) {
      toastError(e);
    }
  };
  return (
    <div
      className="menu"
      style={{ left: menu.x, top: menu.y }}
      ref={menuRef}
      role="menu"
      aria-label={`${node.label} actions`}
    >
      <div className="menu-label">{node.label}</div>
      {node.band_locked && (
        <div className="menu-label small muted" title="The band was set by hand and stays put when subnets change">
          <Lock size={10} /> {node.band} space, set by hand
        </div>
      )}
      <button onClick={onOpen}>Open system</button>
      <button onClick={onToggleSelect}>{isSelected ? "Deselect" : "Select for merge"}</button>
      {BANDS.map((b) => (
        <button key={b} onClick={() => reclassify(node, b)} disabled={node.band === b}>
          <BandDot band={b} /> Move to {b} space
        </button>
      ))}
      {node.band_locked && (
        <button onClick={() => unlockBand(node)} title="Let the subnets and addresses decide its space again">
          <Unlock size={12} /> Back to automatic space
        </button>
      )}
    </div>
  );
}
