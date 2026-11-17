import type { ReactElement } from "react";
import { Paperclip } from "lucide-react";
import { ago } from "../format";
import type { Question } from "../types";
import { cx } from "../ui/cx";

/** An answered (or unanswerable) question's answer, its evidence, and who answered it and when. */
export function QuestionAnswer({
  q,
  cellName,
}: {
  q: Question;
  cellName: (cell: string | null | undefined) => string;
}): ReactElement {
  return (
    <div className={cx("qcard-answer", q.status === "cant" && "cant")}>
      {q.answer}
      {q.evidence.length > 0 && (
        <div className="row-wrap" style={{ gap: 4, marginTop: 4 }}>
          {q.evidence.map((e) => (
            <span key={e.id} className="badge badge-outline">
              <Paperclip size={10} /> {e.caption}
            </span>
          ))}
        </div>
      )}
      {q.answered_by && (
        <div className="tiny muted">
          {q.answered_by.name} ({cellName(q.answered_by.cell)}) · {ago(q.answered_at)}
        </div>
      )}
    </div>
  );
}
