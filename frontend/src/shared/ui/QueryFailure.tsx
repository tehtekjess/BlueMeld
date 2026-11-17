import type { ReactElement } from "react";
import { QueryState, queryFailed, type QueryLike } from "./QueryState";

export interface QueryFailureProps {
  query: QueryLike<unknown>;
  /** The load error's title, e.g. "Could not load the systems". */
  errorTitle: string;
}

/**
 * Why a query failed, as `LoadError` with Try again; nothing while it loads or once it has data. Put it
 * beside a control that stays usable without the data (a picker that also takes a typed value, a list
 * with an add menu), so the failure shows instead of an empty list that reads as "none". When the
 * control is no use without the data, show the failure in its place instead:
 * `{queryFailed(q) ? <QueryState query={q} … /> : <select …/>}` (inside a `Field`, this keeps the select
 * its direct child, so the label still names it). When the data is the content, use `QueryView`.
 */
export function QueryFailure({ query, errorTitle }: QueryFailureProps): ReactElement | null {
  if (!queryFailed(query)) return null;
  return <QueryState query={query} errorTitle={errorTitle} />;
}
