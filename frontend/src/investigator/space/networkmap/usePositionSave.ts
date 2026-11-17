import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@shared/api";
import type { NodePosition } from "@shared/map/NetworkCanvas";
import { toastError } from "@shared/toast";
import { qk } from "../../data";

/** Saving where a drag put systems, and how many times a failed save asked for the map to be drawn again. */
export interface PositionSave {
  save: (moved: readonly NodePosition[]) => void;
  /** Goes up by one on each failed save: the map draws its data again then, though the data has not changed. */
  redraws: number;
}

/**
 * Saves where a drag put systems, all in one request. When the save fails, it says why, draws the map again from its
 * data, so the systems go back where the server has them (the viewer's own saves are not reloaded live), and loads the
 * map again for where others put them meanwhile.
 */
export function usePositionSave(wsId: string): PositionSave {
  const qc = useQueryClient();
  const [redraws, setRedraws] = useState(0);
  const save = (moved: readonly NodePosition[]): void => {
    const positions = moved.map((m) => ({ system_id: m.node_id, x: m.x, y: m.y }));
    api.put(`/workspaces/${wsId}/map/positions`, { positions }).catch((e: unknown) => {
      toastError(e);
      // The map loaded again is usually the same, and an unchanged load does not draw it again: this does.
      setRedraws((n) => n + 1);
      void qc.invalidateQueries({ queryKey: qk.map(wsId) });
    });
  };
  return { save, redraws };
}
