import { useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@shared/api";
import { toastError } from "@shared/toast";
import type { ChartData } from "@shared/types";
import { qk } from "../../data";
import type { Pins, Point } from "./chartTypes";

/** Where people pinned nodes, and pinning, releasing and resetting them. */
export interface PinsState {
  pins: Pins;
  pin: (id: string, x: number, y: number) => void;
  unpin: (id: string) => void;
  /** Releases every pin, for everyone in the workspace; settles once the chart has reloaded. */
  releaseAll: () => Promise<void>;
}

/** A pin or release still being saved (`at` null: released), and which of the node's saves it is. */
interface Pending {
  at: Point | null;
  seq: number;
}

/** The saved positions with the saves still in flight on top. */
function mergePins(saved: Pins, pending: Readonly<Record<string, Pending>>): Record<string, Point> {
  const merged: Record<string, Point | null> = { ...saved };
  for (const [id, p] of Object.entries(pending)) merged[id] = p.at;
  return Object.fromEntries(Object.entries(merged).filter((e): e is [string, Point] => e[1] !== null));
}

/** `record` without the entry `id`. */
function without<T>(record: Readonly<Record<string, T>>, id: string): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([k]) => k !== id));
}

/** The positions with node `id` pinned at `at`, or released (null). */
function withPin(positions: ChartData["positions"], id: string, at: Point | null): ChartData["positions"] {
  return at ? { ...positions, [id]: at } : without(positions, id);
}

/**
 * The chart's pins: the saved positions, updated at once when someone pins or releases a node, and saved in
 * the background. A save that works goes into the loaded chart, so the next reload (someone else's release
 * of every pin, say) shows what the server has; one that fails goes back, and says why. `readOnly` ("as of"
 * a past date) saves nothing; `refresh` reloads the chart.
 */
export function usePins({
  wsId,
  data,
  readOnly,
  refresh,
}: {
  wsId: string;
  data: ChartData | undefined;
  readOnly: boolean;
  refresh: () => Promise<void>;
}): PinsState {
  const qc = useQueryClient();
  const [pending, setPending] = useState<Record<string, Pending>>({});
  const seq = useRef(0);
  const pins = useMemo(() => mergePins(data?.positions ?? {}, pending), [data, pending]);
  const path = `/workspaces/${wsId}/chart/positions`;

  /** Show `at` for node `id` now, save it with `body`, then keep the server's answer in the loaded chart. */
  const save = (id: string, at: Point | null, body: object): void => {
    if (readOnly) return; // "as of" is read-only
    const mine = ++seq.current;
    setPending((p) => ({ ...p, [id]: { at, seq: mine } }));
    const settle = (): void =>
      setPending((p) => {
        return p[id]?.seq === mine ? without(p, id) : p; // else a later move of this node is still being saved
      });
    api
      .put(path, body)
      .then(async () => {
        // a reload already under way may predate this save: let the next one bring it instead
        await qc.cancelQueries({ queryKey: qk.chart(wsId), exact: true });
        qc.setQueryData<ChartData>(qk.chart(wsId), (d) => d && { ...d, positions: withPin(d.positions, id, at) });
      })
      .catch(toastError)
      .finally(settle);
  };
  return {
    pins,
    pin: (id, x, y) => save(id, { x, y }, { positions: [{ node_id: id, x, y }] }),
    unpin: (id) => save(id, null, { unpin: [id] }),
    releaseAll: async () => {
      try {
        await api.post(`${path}/reset`);
        setPending({});
        await refresh();
      } catch (e) {
        toastError(e);
      }
    },
  };
}
