import type { ReactElement, ReactNode } from "react";

interface PageHeadProps {
  title: ReactNode;
  sub?: ReactNode;
  actions?: ReactNode;
}

/** An admin page's title, a sentence under it, and the page's action buttons. */
export function PageHead({ title, sub, actions }: PageHeadProps): ReactElement {
  return (
    <div className="page-head">
      <div className="titles">
        <h1>{title}</h1>
        {sub && <div className="sub">{sub}</div>}
      </div>
      {actions && <div className="row-wrap">{actions}</div>}
    </div>
  );
}
