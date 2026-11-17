import { useState, type ReactElement } from "react";
import { useLabels } from "@shared/auth";
import { Button } from "@shared/ui/Button";
import { Modal } from "@shared/ui/Modal";
import { DeconflictMatches } from "./newinvestigation/DeconflictMatches";
import { NewInvestigationFields } from "./newinvestigation/NewInvestigationFields";
import { useCreateInvestigation, type NewInvestigationPreset } from "./newinvestigation/useCreateInvestigation";
import { useDeconflict, type DeconflictDraft } from "./newinvestigation/useDeconflict";

type Origin = DeconflictDraft["origin"];

/**
 * The "New investigation" dialog: a title, where it started (an observation or a hypothesis) and
 * pasted text, with existing boards that look like the same work offered to join or link instead.
 */
export function NewInvestigation({
  wsId,
  onClose,
  preset,
}: {
  wsId: string;
  onClose: () => void;
  preset?: NewInvestigationPreset;
}): ReactElement {
  const labels = useLabels();
  const [title, setTitle] = useState(preset?.title ?? "");
  const [origin, setOrigin] = useState<Origin>("observation");
  const [note, setNote] = useState(preset?.first_note ?? "");
  const [hypothesis, setHypothesis] = useState("");
  const draft: DeconflictDraft = { wsId, title, note, hypothesis, origin };
  const { matches, checking } = useDeconflict(draft);
  const { busy, create, join } = useCreateInvestigation(draft, { preset, onClose });
  const shownMatches = matches?.length ? matches : null;
  const canCreate = !!title.trim();
  return (
    <Modal
      title={`New ${labels.investigation.toLowerCase() || "investigation"}`}
      onClose={onClose}
      wide={!!shownMatches}
      footer={
        <CreateFooter
          busy={busy}
          canCreate={canCreate}
          anyway={!!shownMatches}
          onCancel={onClose}
          onCreate={() => create()}
        />
      }
    >
      <div className={shownMatches ? "new-inv-grid" : ""}>
        <NewInvestigationFields
          origin={origin}
          setOrigin={setOrigin}
          title={title}
          setTitle={setTitle}
          hypothesis={hypothesis}
          setHypothesis={setHypothesis}
          note={note}
          setNote={setNote}
          onSubmit={() => {
            void create();
          }}
        />
        {shownMatches && (
          <DeconflictMatches
            matches={shownMatches}
            checking={checking}
            canCreate={canCreate}
            onJoin={join}
            onCreateLinked={(inv) => create(inv)}
          />
        )}
      </div>
    </Modal>
  );
}

/** The dialog's footer: a note that only the title is needed, Cancel, and Create (or Create anyway). */
function CreateFooter({
  busy,
  canCreate,
  anyway,
  onCancel,
  onCreate,
}: {
  busy: boolean;
  canCreate: boolean;
  /** Existing work looks similar. */
  anyway: boolean;
  onCancel: () => void;
  onCreate: () => void;
}): ReactElement {
  return (
    <>
      <span className="muted small grow">Only the title is required. Everything else can land on the board later.</span>
      <Button onClick={onCancel}>Cancel</Button>
      <Button variant="primary" busy={busy} disabled={!canCreate} onClick={onCreate}>
        {anyway ? "Create anyway" : "Create"}
      </Button>
    </>
  );
}
