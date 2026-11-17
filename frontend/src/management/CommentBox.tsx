import { useState, type ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Send } from "lucide-react";
import { api } from "@shared/api";
import { toast } from "@shared/toast";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Button } from "@shared/ui/Button";
import { useSubmit } from "@shared/ui/useSubmit";
import { mk } from "./data";

/** A report a comment can be about. */
export interface ReportOption {
  version_id: string;
  label: string;
}

interface CommentBoxProps {
  invId: string;
  /** Reports the comment can be about; none hides the choice. */
  reports: ReportOption[];
  defaultVersionId?: string;
  onPosted?: () => void;
  placeholder?: string;
}

/** Free-text comment on the live investigation, optionally about one report. Ctrl+Enter posts, once. */
export function CommentBox({ invId, reports, defaultVersionId, onPosted, placeholder }: CommentBoxProps): ReactElement {
  const qc = useQueryClient();
  const [body, setBody] = useState("");
  const [ver, setVer] = useState(defaultVersionId || "");
  // the button and Ctrl+Enter share one guard: a second press while the post is in flight sends nothing
  const { submit: post, busy } = useSubmit(
    async () => {
      const sent = body;
      await api.post(`/management/investigations/${invId}/comments`, {
        body: sent.trim(),
        version_id: ver || undefined,
      });
      setBody((current) => afterPosting(current, sent));
      toast("Comment posted; the team sees it on their board");
      void qc.invalidateQueries({ queryKey: mk.inv(invId) });
      void qc.invalidateQueries({ queryKey: ["mgmt", "version"] });
      onPosted?.();
    },
    { ready: !!body.trim() },
  );
  return (
    <div className="mg-comment-box">
      <AutoTextarea
        minRows={2}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder={placeholder || "A question or comment for the team"}
        aria-label="Comment"
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            void post(); // post shows its own errors
          }
        }}
      />
      <div className="row-wrap">
        {reports.length > 0 && (
          <select
            className="select mg-about"
            value={ver}
            onChange={(e) => setVer(e.target.value)}
            aria-label="About which report"
          >
            <option value="">About the investigation in general</option>
            {reports.map((r) => (
              <option key={r.version_id} value={r.version_id}>
                About {r.label}
              </option>
            ))}
          </select>
        )}
        <span className="spacer" />
        <Button
          variant="primary"
          icon={<Send size={14} />}
          busy={busy}
          disabled={!body.trim()}
          onClick={post}
          kbd="Ctrl↵"
        >
          Post comment
        </Button>
      </div>
    </div>
  );
}

/** What stays in the box once `sent` is posted: nothing, or what was typed after it while the post was in flight. */
function afterPosting(current: string, sent: string): string {
  return current.startsWith(sent) ? current.slice(sent.length).trimStart() : current;
}
