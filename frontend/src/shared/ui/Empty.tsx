import type { ReactElement, ReactNode } from "react";
import { useGlossary, type TermId } from "../glossary";
import { Term } from "./Term";

export interface EmptyProps {
  icon?: ReactNode;
  title?: string;
  /** The glossary term the missing thing is: its plain meaning comes first, so the state says what the thing
   * is for before saying how it fills. */
  term?: TermId;
  /** How it fills. */
  children?: ReactNode;
  /** The one thing to do next: a button (two at most) or a link. Leave it out for someone who can't do it. */
  action?: ReactNode;
}

/** "Observable: a value you found…", the term explained on hover and focus. */
function TermLine({ id }: { id: TermId }): ReactElement {
  const short = useGlossary()[id].short;
  return (
    <div className="small empty-text">
      <Term id={id} />: {short.charAt(0).toLowerCase() + short.slice(1)}
    </div>
  );
}

/** An empty state: an icon, a title, what the missing thing is for, how it fills, and what to do next. */
export function Empty({ icon, title, term, children, action }: EmptyProps): ReactElement {
  return (
    <div className="empty">
      {icon}
      {title && <div className="empty-title">{title}</div>}
      {term && <TermLine id={term} />}
      {children && <div className="small empty-text">{children}</div>}
      {action && <div className="empty-action">{action}</div>}
    </div>
  );
}
