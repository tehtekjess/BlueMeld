// IOC vetting queries (GET /intel/iocs).
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { api } from "@shared/api";
import type { Observable } from "@shared/types";
import { ik } from "../keys";

/** GET /intel/iocs row. */
export interface IocRow extends Observable {
  workspace_id: string;
  workspace_name: string | null;
  investigations: number;
}

/** The IOC states the page has a tab for. */
export type IocTab = "candidate" | "yes" | "no";

/** The observables in one IOC state. */
export function useIocs(tab: IocTab): UseQueryResult<IocRow[]> {
  return useQuery({ queryKey: ik.iocs(tab), queryFn: () => api.get<IocRow[]>(`/intel/iocs?state=${tab}`) });
}

/** Every candidate, confirmed and rejected observable, for the tab counts. */
export function useIocCounts(): UseQueryResult<IocRow[]> {
  return useQuery({ queryKey: ik.iocCounts, queryFn: () => api.get<IocRow[]>("/intel/iocs?state=candidate,yes,no") });
}

/** The rows the filters keep: by workspace, type, and a search over the value and the note. */
export function filterIocs(all: IocRow[], ws: string, type: string, q: string): IocRow[] {
  const s = q.toLowerCase();
  const matches = (o: IocRow) => o.value.toLowerCase().includes(s) || (o.ioc_note || "").toLowerCase().includes(s);
  return all.filter((o) => (!ws || o.workspace_id === ws) && (!type || o.type === type) && (!q.trim() || matches(o)));
}
