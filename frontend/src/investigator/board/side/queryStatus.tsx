// The side pane's lists show a query's three states the same way: failed, loading, or empty.
import type { ReactElement } from "react";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";

/** The parts of a query result the states need. */
export interface QueryLike {
  data: unknown;
  isError: boolean;
  isLoading: boolean;
  error: unknown;
  refetch: () => unknown;
}

export interface QueryStatusOptions {
  /** The LoadError's title when the query failed. */
  errorTitle: string;
  /** The loaded list is empty: show `empty`. */
  isEmpty: boolean;
  empty: ReactElement;
}

/** `LoadError` (with Try again), `Loading`, or the empty state; null once there is data to show. A failed
 * refetch keeps the data it had, so only a query with no data shows its error. */
export function queryStatus(q: QueryLike, { errorTitle, isEmpty, empty }: QueryStatusOptions): ReactElement | null {
  if (q.isError && q.data === undefined)
    return <LoadError error={q.error} onRetry={() => void q.refetch()} title={errorTitle} />;
  if (q.isLoading) return <Loading />;
  if (isEmpty) return empty;
  return null;
}
