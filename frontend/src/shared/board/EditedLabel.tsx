// The **edited** label on a card whose text changed after it was posted, and the edit history it opens: each
// editing session's text before it beside the text it left. A lead of the card's team may forget the history.
import { useState, type ReactElement } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { plural } from "../format";
import { toast } from "../toast";
import type { Card, CardHistory } from "../types";
import { Button } from "../ui/Button";
import { Confirm } from "../ui/Confirm";
import { DiffTable } from "../ui/DiffTable";
import { Empty } from "../ui/Empty";
import { Modal } from "../ui/Modal";
import { QueryView } from "../ui/QueryView";
import { HISTORY_HEADS, historyRows } from "./cardHistory";

/** The **edited** label after a card's time, when its edit history keeps an earlier text; it opens the history. */
export function EditedLabel({ card }: { card: Card }): ReactElement | null {
  const [open, setOpen] = useState(false);
  if (!card.revision_count) return null;
  return (
    // a click on the label, or in the history over the page, doesn't reach the card, which a click selects
    <span onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        className="bcard-edited"
        aria-haspopup="dialog"
        title={`Edited ${plural(card.revision_count, "time")}: see the earlier text`}
        onClick={() => setOpen(true)}
      >
        edited
      </button>
      {open && <HistoryDialog card={card} onClose={() => setOpen(false)} />}
    </span>
  );
}

function HistoryDialog({ card, onClose }: { card: Card; onClose: () => void }): ReactElement {
  const history = useQuery({
    // keyed by the card's last change too, so a change while the dialog is open shows in it
    queryKey: ["card-history", card.id, card.updated_at],
    queryFn: () => api.get<CardHistory>(`/cards/${card.id}/revisions`),
    placeholderData: keepPreviousData,
  });
  const forgettable = history.data?.can_forget === true && history.data.revisions.length > 0;
  return (
    <Modal
      title="Edit history"
      onClose={onClose}
      wide
      footer={forgettable ? <ForgetHistory cardId={card.id} onForgotten={onClose} /> : undefined}
    >
      <p className="small muted">
        Each edit, newest first: the text before it and the text it left. The lines it changed are marked.
      </p>
      <QueryView
        query={history}
        errorTitle="Could not load the card's history"
        empty={<Empty title="No earlier text">The card&apos;s earlier text is no longer kept.</Empty>}
        isEmpty={(h) => !h.revisions.length}
      >
        {(h) => <DiffTable rows={historyRows(h)} heads={HISTORY_HEADS} />}
      </QueryView>
    </Modal>
  );
}

/** A lead's **Forget this history**, with its confirmation; once the history is forgotten, the dialog closes. */
function ForgetHistory({ cardId, onForgotten }: { cardId: string; onForgotten: () => void }): ReactElement {
  const [asking, setAsking] = useState(false);
  return (
    <>
      <Button variant="danger" onClick={() => setAsking(true)}>
        Forget this history
      </Button>
      {asking && (
        <Confirm
          title="Forget this card's history?"
          body="Its earlier texts go for good; the card keeps the text it has now. Do this for text that should never have been kept, such as personal data. It is audited."
          confirmLabel="Forget the history"
          danger
          onConfirm={async () => {
            await api.del(`/cards/${cardId}/revisions`);
            toast("The card's earlier texts are forgotten");
            onForgotten();
          }}
          onClose={() => setAsking(false)}
        />
      )}
    </>
  );
}
