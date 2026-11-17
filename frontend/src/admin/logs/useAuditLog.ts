import { useCallback, useRef, useState } from "react";
import { api, qs } from "@shared/api";
import { toastError } from "@shared/toast";
import type { AuditRow } from "../data";

/** Entries per request; a full page means there may be older ones. */
const AUDIT_PAGE_SIZE = 100;

/** The audit log's filters, as typed in the form. */
export interface AuditFilters {
  /** The start of the action name, e.g. "version.". */
  action: string;
  /** A user id, or "" for anyone. */
  actor: string;
  target: string;
}

export const NO_AUDIT_FILTERS: Readonly<AuditFilters> = { action: "", actor: "", target: "" };

export interface AuditLog {
  rows: AuditRow[];
  loading: boolean;
  /** True when the last page was full, so older entries may exist. */
  more: boolean;
  /** Why the first page failed to load; a later page's failure is toasted instead. */
  error: unknown;
  /** The filters of the newest page loaded (or loading): the ones the rows match, for Load older and Try again. */
  filters: Readonly<AuditFilters>;
  /** Load the newest page (replacing the rows), or the page of entries older than `before`. Only the latest
   * call's answer is shown; an earlier call still in flight is dropped. */
  load: (filters: AuditFilters, before?: number) => Promise<void>;
}

/** The audit log, loaded a page at a time with the filters each call passes. */
export function useAuditLog(): AuditLog {
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [shown, setShown] = useState<Readonly<AuditFilters>>(NO_AUDIT_FILTERS);

  // The number of the newest load: an answer to an earlier one (Load older racing a filter change, or a
  // slow filter overtaken by the next) is dropped, so the latest request wins.
  const newest = useRef(0);

  const load = useCallback(async (filters: AuditFilters, before?: number): Promise<void> => {
    const request = ++newest.current;
    const stale = (): boolean => request !== newest.current;
    setLoading(true);
    if (!before) {
      setError(null);
      setShown(filters);
    }
    try {
      const page = await api.get<AuditRow[]>(
        `/admin/audit${qs({
          action: filters.action.trim(),
          actor_id: filters.actor,
          target_id: filters.target.trim(),
          before,
          limit: AUDIT_PAGE_SIZE,
        })}`,
      );
      if (stale()) return;
      setRows((prev) => (before ? [...prev, ...page] : page));
      setMore(page.length === AUDIT_PAGE_SIZE);
    } catch (e) {
      if (stale()) return;
      if (before) toastError(e);
      else {
        // a failed first page is not "No entries match"
        setRows([]);
        setMore(false);
        setError(e);
      }
    } finally {
      if (!stale()) setLoading(false);
    }
  }, []);

  return { rows, loading, more, error, filters: shown, load };
}
