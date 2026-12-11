// The line under an investigation's header that names the questions on its team's plan that it serves (SPEC 2.21).
import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { ClipboardList } from "lucide-react";
import { useMe } from "../auth";
import type { BoardPlanQuestion } from "../types";
import { questionPath } from "./planPlace";
import { isOpen } from "./questions";
import "./plan.css";
import "./plan-links.css";

export interface BoardPlanLineProps {
  /** The ones it serves, in the order they are worked. */
  questions: readonly BoardPlanQuestion[];
  /** The team's plan, in the area that shows the investigation. */
  planPath: string;
  /** Show all of them. */
  onAll: () => void;
}

/** One line however many there are: the first that is still to be answered, of the reader's own before the others', and
 * a button that counts the rest. Nothing when there are none. */
export function BoardPlanLine({ questions, planPath, onAll }: BoardPlanLineProps): ReactElement | null {
  const me = useMe().user.id;
  const open = questions.filter(isOpen);
  const named = open.find((q) => q.owner?.id === me) ?? open[0] ?? questions[0];
  if (!named) return null;
  const more = questions.length - 1;
  return (
    <div className="plan-board-line">
      <ClipboardList size={13} aria-hidden />
      <span className="plan-board-line-label">{more ? "Plan questions:" : "Plan question:"}</span>
      <Link to={questionPath(planPath, named.id)} title={named.text} className="ellipsis">
        {named.text}
      </Link>
      {more > 0 && (
        <button type="button" className="plan-link-button" onClick={onAll}>
          and {more} more
        </button>
      )}
    </div>
  );
}
