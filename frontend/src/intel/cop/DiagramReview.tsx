import { useEffect, useMemo, useState, type ReactElement } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { Button } from "@shared/ui/Button";
import { Confirm } from "@shared/ui/Confirm";
import { Modal } from "@shared/ui/Modal";
import { QueryState } from "@shared/ui/QueryState";
import { Spinner } from "@shared/ui/Spinner";
import { useCopSystems, useUpload } from "./data";
import { cloneProposal, existingByName, isWorking, type Proposal, type UploadRow } from "./proposal";
import { ProposalEditor } from "./ProposalEditor";
import { useProposalDecision, type DecisionBusy } from "./useProposalDecision";

interface DiagramReviewProps {
  id: string;
  onClose: () => void;
  /** The proposal was accepted or discarded. */
  onFinished: () => void;
}

/** Review the map agent's proposal: edit or remove systems, subnets, and links, then accept the
 * edited proposal into the COP or discard it. */
export function DiagramReview({ id, onClose, onFinished }: DiagramReviewProps): ReactElement {
  const q = useUpload(id);
  const cop = useCopSystems();
  const [edit, setEdit] = useState<Proposal | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const decision = useProposalDecision({ uploadId: id, onFinished, onAcceptFailed: () => void q.refetch() });
  const u = q.data;
  const proposal = u?.status === "proposal_ready" ? u.proposal : null;
  // The first time a proposal is ready, copy it to edit.
  useEffect(() => {
    if (!edit && proposal) setEdit(cloneProposal(proposal));
  }, [edit, proposal]);
  // Rows that update an existing COP system (matched by hostname or IP, as the server does).
  const existing = useMemo(() => existingByName(cop.data ?? []), [cop.data]);
  const ready = u?.status === "proposal_ready" && edit !== null;
  const count = edit?.hosts.length ?? 0;
  return (
    <Modal
      wide
      title={u ? `Diagram: ${u.filename}` : "Diagram proposal"}
      onClose={onClose}
      footer={
        <ReviewFooter
          ready={ready}
          count={count}
          busy={decision.busy}
          onClose={onClose}
          onDiscard={() => setConfirmDiscard(true)}
          onAccept={() => (edit ? decision.accept(edit) : undefined)}
        />
      }
    >
      <ReviewBody q={q} edit={ready ? edit : null} existing={existing} onEdit={setEdit} />
      {confirmDiscard && (
        <Confirm
          title="Discard this proposal?"
          body="Nothing from the diagram enters the COP. Upload it again to get a new proposal."
          danger
          confirmLabel="Discard"
          onClose={() => setConfirmDiscard(false)}
          onConfirm={decision.discard}
        />
      )}
    </Modal>
  );
}

interface ReviewFooterProps {
  ready: boolean;
  count: number;
  /** The decision running; while one runs, neither can start. */
  busy: DecisionBusy;
  onClose: () => void;
  onDiscard: () => void;
  onAccept: () => void;
}

function ReviewFooter({ ready, count, busy, onClose, onDiscard, onAccept }: ReviewFooterProps): ReactElement {
  return (
    <>
      <span className="grow muted small">
        {ready
          ? "Nothing enters the COP until you accept. New systems take the band shown (outside infrastructure goes to the red and grey layer); change it afterwards under COP systems."
          : null}
      </span>
      <Button onClick={onClose}>Close</Button>
      {ready && (
        <>
          <Button variant="danger" busy={busy === "discard"} disabled={busy !== ""} onClick={onDiscard}>
            Discard
          </Button>
          <Button variant="primary" busy={busy === "accept"} disabled={!count || busy !== ""} onClick={onAccept}>
            Accept {count} system{count === 1 ? "" : "s"}
          </Button>
        </>
      )}
    </>
  );
}

interface ReviewBodyProps {
  q: UseQueryResult<UploadRow>;
  /** The proposal being edited, once the upload is ready to review. */
  edit: Proposal | null;
  existing: Map<string, string>;
  onEdit: (p: Proposal) => void;
}

function ReviewBody({ q, edit, existing, onEdit }: ReviewBodyProps): ReactElement | null {
  const u = q.data;
  if (!u) return <QueryState query={q} errorTitle="Could not load the upload" />;
  if (isWorking(u.status))
    return (
      <div className="row" style={{ padding: 24, justifyContent: "center" }}>
        <Spinner /> The map agent is reading the diagram. A small one takes about a minute, a large one a few; you can
        close this and come back.
      </div>
    );
  if (u.status === "failed")
    return <div className="callout callout-danger">{u.error || "The diagram could not be read."}</div>;
  if (!edit)
    return (
      <div className="callout">This upload was {u.status.replace("_", " ")}; there is nothing left to review.</div>
    );
  return <ProposalEditor edit={edit} existing={existing} onEdit={onEdit} />;
}
