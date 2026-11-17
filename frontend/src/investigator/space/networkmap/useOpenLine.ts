import { useNavigate } from "react-router-dom";
import { api } from "@shared/api";
import { toastError } from "@shared/toast";
import type { ClickedLine } from "@shared/map/NetworkCanvas";
import type { TTPReport } from "@shared/types";
import { ttpHref } from "../../data";

/**
 * Opening a line on the map: a TTP report line opens its report on its board; an events line opens
 * its board, or `onEventLine` when several boards drew it. `ttps` is the workspace's report list, when loaded.
 */
export function useOpenLine(
  wsId: string,
  {
    ttps,
    onEventLine,
  }: { ttps: readonly { id: string; investigation_id: string }[] | undefined; onEventLine: (l: ClickedLine) => void },
): (l: ClickedLine) => Promise<void> {
  const nav = useNavigate();
  /** The board a TTP report came from: from the loaded list, or asked of the server. */
  const originOf = async (ttpId: string): Promise<string> => {
    const known = ttps?.find((t) => t.id === ttpId)?.investigation_id;
    if (known) return known;
    return (await api.get<TTPReport>(`/ttp-reports/${ttpId}`)).investigation_id;
  };
  return async (l) => {
    if (l.layer === "events") {
      const ids = l.investigations ?? [];
      if (ids.length === 1) void nav(`/w/${wsId}/i/${ids[0]}`);
      else onEventLine(l);
      return;
    }
    if (!l.ttp_id) return;
    let inv: string;
    try {
      inv = await originOf(l.ttp_id);
    } catch (e) {
      toastError(e);
      return;
    }
    void nav(ttpHref(wsId, inv, l.ttp_id));
  };
}
