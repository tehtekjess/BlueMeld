// Evidence tab: every hashed item on the board, what relies on it, and its handling marks.
import { useState, type ReactElement } from "react";
import { ClipboardPaste, Paperclip } from "lucide-react";
import { api } from "@shared/api";
import { Button } from "@shared/ui/Button";
import { Confirm } from "@shared/ui/Confirm";
import { Empty } from "@shared/ui/Empty";
import { Term } from "@shared/ui/Term";
import { toastError } from "@shared/toast";
import type { Evidence } from "@shared/types";
import { useEvidence } from "../../data";
import { canEdit, useBoardCtx } from "../ctx";
import { EvidenceRow, type EvidencePatch } from "./EvidenceRow";
import { queryStatus } from "./queryStatus";

/** Hash characters quoted in the tombstone dialog. */
const HASH_QUOTED_CHARS = 16;

/** Confirm a tombstone, with a reason for the audit log. A refusal (legal hold, …) stays in it. */
function TombstoneDialog({ e, onClose }: { e: Evidence; onClose: () => void }): ReactElement {
  const b = useBoardCtx();
  return (
    <Confirm
      title="Tombstone this evidence?"
      danger
      body={
        <>
          The file becomes unrecoverable through BlueMeld. Its SHA-256{" "}
          <span className="mono small">{e.sha256.slice(0, HASH_QUOTED_CHARS)}…</span> and the audit trail remain. Legal
          hold blocks this.
        </>
      }
      requireText="Reason (recorded in the audit log)"
      confirmLabel="Tombstone"
      onConfirm={async (reason) => {
        await api.post(`/evidence/${e.id}/tombstone`, { reason });
        await b.changed();
      }}
      onClose={onClose}
    />
  );
}

export interface EvidenceTabProps {
  /** Pick a file to upload (the composer's file picker). */
  onUpload: () => void;
  /** Add findings: paste what a search or a tool found; it is saved as evidence. */
  onFindings: () => void;
}

/** No evidence yet: what it is, how it arrives, and Add findings or Attach a file for the team. */
function NoEvidence({ onUpload, onFindings }: EvidenceTabProps): ReactElement {
  const b = useBoardCtx();
  const findings = canEdit(b);
  const attach = b.perms.team && b.perms.can_post;
  const actions = (findings || attach) && (
    <>
      {findings && (
        <Button size="sm" variant="primary" icon={<ClipboardPaste size={13} />} onClick={onFindings}>
          Add findings
        </Button>
      )}
      {attach && (
        <Button size="sm" icon={<Paperclip size={13} />} onClick={onUpload}>
          Attach a file
        </Button>
      )}
    </>
  );
  return (
    <Empty title="No evidence yet" term="evidence" action={actions}>
      Screenshots and files are evidence as soon as you add them. Add findings keeps what you paste as evidence too, and
      a pasted card can be promoted from its menu (O).
    </Empty>
  );
}

export function EvidenceTab({ onUpload, onFindings }: EvidenceTabProps): ReactElement {
  const b = useBoardCtx();
  const evidence = useEvidence(b.invId);
  const [tomb, setTomb] = useState<Evidence | null>(null);
  const list = evidence.data ?? [];
  const patch: EvidencePatch = (id, body) => api.patch(`/evidence/${id}`, body).then(b.changed).catch(toastError);
  const status = queryStatus(evidence, {
    errorTitle: "Could not load the evidence",
    isEmpty: !list.length,
    empty: <NoEvidence onUpload={onUpload} onFindings={onFindings} />,
  });
  return (
    <div className="pane-body">
      <div className="pane-toolbar">
        <span className="muted small grow">
          Hashed on arrival and immutable. Screenshots and files are <Term id="evidence">evidence</Term> at once;
          promote a pasted excerpt from its card menu.
        </span>
        {b.perms.team && b.perms.can_post && (
          <Button size="sm" icon={<Paperclip size={13} />} onClick={onUpload} kbd="S">
            Upload
          </Button>
        )}
      </div>
      {status ?? (
        <ul className="r-evidence">
          {list.map((e, i) => (
            <EvidenceRow key={e.id} e={e} n={i + 1} patch={patch} onTombstone={setTomb} />
          ))}
        </ul>
      )}
      {tomb && <TombstoneDialog e={tomb} onClose={() => setTomb(null)} />}
    </div>
  );
}
