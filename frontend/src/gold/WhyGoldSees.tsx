import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { LifeBuoy, ListTodo } from "lucide-react";
import type { ActionRequest, AssistanceRequest } from "@shared/types";
import { targetName } from "./data";

/** Why Gold can read a board: its open questions and approved tasks on it, each a link to the item.
 * Nothing when there are none. */
export function WhyGoldSees({
  assistance,
  tasks,
}: {
  assistance: AssistanceRequest[];
  tasks: ActionRequest[];
}): ReactElement | null {
  if (assistance.length === 0 && tasks.length === 0) return null;
  return (
    <div className="gd-why">
      {assistance.map((a) => (
        <Link key={a.id} to={`/assistance/${a.id}`} className="gd-why-item">
          <LifeBuoy size={15} /> Open question{a.platform ? ` (${a.platform})` : ""}:{" "}
          <span className="ellipsis">{a.question}</span>
        </Link>
      ))}
      {tasks.map((t) => (
        <Link key={t.id} to="/tasks" className="gd-why-item">
          <ListTodo size={15} /> Task: {t.action_type?.label} on <span className="mono">{targetName(t)}</span>
        </Link>
      ))}
    </div>
  );
}
