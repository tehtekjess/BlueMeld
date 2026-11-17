import type { ReactElement } from "react";
import { Link2, MessageSquare } from "lucide-react";
import { useLabels } from "@shared/auth";
import { CardView } from "@shared/board/CardView";
import type { VersionDetail } from "@shared/types";
import { Button } from "@shared/ui/Button";
import { CommentBox } from "../CommentBox";

interface VersionCommentsProps {
  v: VersionDetail;
  /** The investigation comments go to; null until one behind the report is shared with Management. */
  commentInv: string | null;
  onSuggest: () => void;
}

/** Comments on the report (they go to the team's board), a comment box, and "Suggest a change". */
export function VersionComments({ v, commentInv, onSuggest }: VersionCommentsProps): ReactElement {
  const labels = useLabels();
  return (
    <section className="panel">
      <div className="panel-head">
        <MessageSquare size={16} className="muted" />
        <h3>Comments</h3>
        {v.comments.length > 0 && <span className="badge">{v.comments.length}</span>}
        <span className="spacer" />
        {commentInv && (
          <Button size="sm" icon={<Link2 size={14} />} onClick={onSuggest}>
            Suggest a change
          </Button>
        )}
      </div>
      <div className="panel-pad mg-comments">
        {v.comments.length === 0 && (
          <div className="muted small">
            No comments on this report yet. Comments go to the team's board, next to the report.
          </div>
        )}
        {v.comments.map((c) => (
          <CardView key={c.id} card={c} labels={labels} chipsDisabled />
        ))}
        {commentInv ? (
          <CommentBox
            invId={commentInv}
            reports={[]}
            defaultVersionId={v.id}
            placeholder={`A question or comment for the team about ${v.key}`}
          />
        ) : (
          <div className="muted small">Comments open once the investigation behind this report is shared with you.</div>
        )}
      </div>
    </section>
  );
}
