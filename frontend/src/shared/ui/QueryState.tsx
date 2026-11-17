// What a query shows until it has data. Three components share this, each for one job:
//
//   QueryView     the data is the content: Loading, then LoadError with Try again, then `empty` or the data.
//   QueryState    the content renders without the data (a header, a form), or comes from several queries:
//                 Loading or LoadError beside it until the data is there, then nothing.
//   QueryFailure  a control that stays usable without the data (a picker that also takes a typed value):
//                 nothing while it loads; a failure shows beside the control.
//
// A control that is no use without its data shows the failure in its place:
// `{queryFailed(q) ? <QueryState query={q} … /> : <select …/>}`. A failed refetch keeps the data it had, so
// `queryFailed` (failed, with nothing to show) is the one test of failure.
import type { ReactElement } from "react";
import { LoadError } from "./LoadError";
import { Loading } from "./Loading";

/** The parts of a TanStack query result that `QueryState` and `QueryView` read; a `UseQueryResult` is one. */
export interface QueryLike<T> {
  data: T | undefined;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

/** The query failed and has no data to show (a failed refetch keeps the data it had, so that isn't one). */
export function queryFailed(query: QueryLike<unknown>): boolean {
  return query.isError && query.data === undefined;
}

export interface QueryStateProps {
  query: QueryLike<unknown>;
  /** The load error's title, e.g. "Could not load the releases". */
  errorTitle: string;
  /** The text beside the spinner; "Loading…" by default. */
  loadingLabel?: string;
}

/**
 * What a query shows until it has data: `Loading`, or `LoadError` with Try again (which refetches) once it
 * has failed; nothing once the data is there. For a screen that renders before its data loads, or from more
 * than one query. When the data is the content, use `QueryView`; for a control that works without the data,
 * `QueryFailure` (see the top of this file).
 */
export function QueryState({ query, errorTitle, loadingLabel }: QueryStateProps): ReactElement | null {
  if (query.data !== undefined) return null;
  if (queryFailed(query))
    return <LoadError error={query.error} title={errorTitle} onRetry={() => void query.refetch()} />;
  return <Loading label={loadingLabel} />;
}
