import type { DragEvent, ReactElement, ReactNode } from "react";
import { cx } from "./cx";

/** A titled section of a side pane or report, with an optional count, actions, and drop target. */
export function Section({
  title,
  count,
  actions,
  children,
  id,
  onDragOver,
  onDrop,
  highlight,
}: {
  title: ReactNode;
  count?: number;
  actions?: ReactNode;
  children: ReactNode;
  id?: string;
  onDragOver?: (e: DragEvent) => void;
  onDrop?: (e: DragEvent) => void;
  highlight?: boolean;
}): ReactElement {
  return (
    <section id={id} className={cx("rsec", highlight && "rsec-drop")} onDragOver={onDragOver} onDrop={onDrop}>
      <header className="rsec-head">
        <span className="rsec-title">{title}</span>
        {count !== undefined && <span className="badge">{count}</span>}
        <span className="spacer" />
        {actions}
      </header>
      <div className="rsec-body">{children}</div>
    </section>
  );
}
