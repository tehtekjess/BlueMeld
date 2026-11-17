import type { ReactElement, ReactNode } from "react";

interface PageHeadProps {
  title: ReactNode;
  sub?: ReactNode;
  /** Actions, on the right. */
  children?: ReactNode;
}

/** A page's title, subtitle and actions. */
export function PageHead({ title, sub, children }: PageHeadProps): ReactElement {
  return (
    <div className="page-head">
      <div className="titles">
        <h1>{title}</h1>
        {sub && <div className="sub">{sub}</div>}
      </div>
      {children}
    </div>
  );
}
