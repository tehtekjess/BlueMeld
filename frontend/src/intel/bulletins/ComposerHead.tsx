import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Save, Send, Trash2 } from "lucide-react";
import { useLabels } from "@shared/auth";
import { fmtTime } from "@shared/format";
import { Button } from "@shared/ui/Button";
import type { Bulletin } from "@shared/types";

/** The status badge's tone; a draft has none. */
const STATUS_BADGE: Readonly<Record<string, string>> = { published: "badge-ok", scheduled: "badge-info" };

interface ComposerHeadProps {
  /** The bulletin's id; undefined while composing a new one. */
  bid: string | undefined;
  /** The bulletin as saved, once loaded. */
  b: Bulletin | undefined;
  /** The title in the form. */
  title: string;
  readOnly: boolean;
  isLead: boolean;
  dirty: boolean;
  saving: boolean;
  onSave: () => void;
  onPublish: () => void;
  onDelete: () => void;
}

/** The composer's title, status, and the save, publish and delete buttons. */
export function ComposerHead({
  bid,
  b,
  title,
  readOnly,
  isLead,
  dirty,
  saving,
  onSave,
  onPublish,
  onDelete,
}: ComposerHeadProps): ReactElement {
  const labels = useLabels();
  const noun = labels.bulletin || "Bulletin";
  return (
    <div className="page-head">
      <div className="titles">
        <Link to="/bulletins" className="row small" style={{ gap: 4 }}>
          <ArrowLeft size={13} /> {labels.bulletins}
        </Link>
        <h1>{bid ? title || noun : `New ${noun.toLowerCase()}`}</h1>
        {b && <StatusLine b={b} />}
      </div>
      {!readOnly && (
        <div className="row-wrap">
          {bid && (
            <Button variant="ghost" icon={<Trash2 size={14} />} onClick={onDelete}>
              Delete draft
            </Button>
          )}
          <Button icon={<Save size={14} />} busy={saving} disabled={bid ? !dirty : !title.trim()} onClick={onSave}>
            Save draft
          </Button>
          {isLead && (
            <Button variant="primary" icon={<Send size={14} />} disabled={!title.trim()} onClick={onPublish}>
              Publish…
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function StatusLine({ b }: { b: Bulletin }): ReactElement {
  return (
    <div className="sub row-wrap">
      <span className={`badge ${STATUS_BADGE[b.status] ?? ""}`}>{b.status}</span>
      {b.status === "published" && (
        <span>
          Published {fmtTime(b.published_at)} {b.published_by_name && `by ${b.published_by_name}`}
        </span>
      )}
      {b.status === "scheduled" && <span>Scheduled for {fmtTime(b.scheduled_for)}</span>}
    </div>
  );
}
