import { useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api, qs } from "@shared/api";
import type { Investigation } from "@shared/types";

/** Ask the server this long after typing stops. */
const LOOKUP_DELAY_MS = 300;
/** Shorter values match too much to be worth asking about. */
const MIN_VALUE_CHARS = 2;

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Boards with a confirmed observable containing `host` (asked of the server 300 ms after typing
 * stops). `ids` is null while there is nothing to filter by yet, so the rows stay on screen; `refetch`
 * asks again after a failed lookup. */
export function useInvestigationsByValue(
  wsId: string,
  host: string,
): { ids: Set<string> | null; loading: boolean; error: unknown; refetch: () => Promise<unknown> } {
  const v = useDebounced(host.trim(), LOOKUP_DELAY_MS);
  const on = v.length >= MIN_VALUE_CHARS && host.trim().length >= MIN_VALUE_CHARS;
  const q = useQuery({
    queryKey: ["list-host", wsId, v],
    queryFn: () => api.get<Investigation[]>(`/workspaces/${wsId}/investigations${qs({ host: v })}`),
    enabled: v.length >= MIN_VALUE_CHARS,
    placeholderData: keepPreviousData,
  });
  return {
    ids: on && q.data ? new Set(q.data.map((i) => i.id)) : null,
    loading: on && (q.isFetching || v !== host.trim()),
    error: on ? q.error : null,
    refetch: q.refetch,
  };
}
