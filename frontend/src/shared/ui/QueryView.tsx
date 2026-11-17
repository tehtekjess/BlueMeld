import type { ReactElement, ReactNode } from "react";
import { QueryState, type QueryLike, type QueryStateProps } from "./QueryState";

/** An empty list: the default test for `QueryView`'s empty state. */
function isEmptyList(data: unknown): boolean {
  return Array.isArray(data) && data.length === 0;
}

interface QueryViewProps<T> extends Omit<QueryStateProps, "query"> {
  query: QueryLike<T>;
  /** The empty state (an `Empty` saying what would fill it), shown when `isEmpty(data)`. Without one,
   * `children` gets the empty data. */
  empty?: ReactNode;
  /** Whether the data counts as empty; an empty list by default. */
  isEmpty?: (data: T) => boolean;
  /** Renders the data. */
  children: (data: T) => ReactNode;
}

/**
 * A query's three visible states (typescript.md §5): `Loading`, then `LoadError` with Try again if it
 * fails, then `empty` or the data. A failed refetch keeps showing the data it had. For when the data is the
 * content; for content that renders before its data use `QueryState`, and for a control that works without
 * it, `QueryFailure` (see `QueryState.tsx`).
 *
 *   <QueryView query={useCopReleases()} errorTitle="Could not load the releases" empty={<Empty title="No releases yet" />}>
 *     {(rows) => <ReleaseTable rows={rows} />}
 *   </QueryView>
 */
export function QueryView<T>({
  query,
  errorTitle,
  loadingLabel,
  empty,
  isEmpty = isEmptyList,
  children,
}: QueryViewProps<T>): ReactElement {
  const { data } = query;
  if (data === undefined) return <QueryState query={query} errorTitle={errorTitle} loadingLabel={loadingLabel} />;
  if (empty !== undefined && isEmpty(data)) return <>{empty}</>;
  return <>{children(data)}</>;
}
