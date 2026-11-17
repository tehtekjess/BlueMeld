import type { ReactElement, ReactNode } from "react";

export interface RSectionProps {
  title: string;
  /** How many items the section lists, shown as a badge. */
  count?: number;
  children: ReactNode;
  /** Controls at the right of the heading. */
  extra?: ReactNode;
}

/** A section of the read-only report view: a heading with an optional count, then its body. */
export function RSection({ title, count, children, extra }: RSectionProps): ReactElement {
  return (
    <section className="rview-sec">
      <h3 className="rview-h">
        {title} {count !== undefined && <span className="badge">{count}</span>}
        <span className="spacer" />
        {extra}
      </h3>
      {children}
    </section>
  );
}
