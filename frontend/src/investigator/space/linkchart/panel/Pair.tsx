import type { ReactElement, ReactNode } from "react";

/** One term and its value in a panel's description list (`dl.lc-kv`). */
export function Pair({ term, children }: { term: string; children: ReactNode }): ReactElement {
  return (
    <>
      <dt>{term}</dt>
      <dd>{children}</dd>
    </>
  );
}
