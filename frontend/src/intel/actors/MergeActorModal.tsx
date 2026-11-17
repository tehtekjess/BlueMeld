import { useState, type ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast, toastError } from "@shared/toast";
import { Button } from "@shared/ui/Button";
import { Field } from "@shared/ui/Field";
import { Modal } from "@shared/ui/Modal";
import type { ThreatActor } from "@shared/types";
import { ActorSelect } from "../common/ActorSelect";
import { ik } from "../keys";
import { mergeActor } from "./data";

interface MergeActorModalProps {
  actor: ThreatActor;
  onClose: () => void;
  /** Called with the surviving actor's id after the merge. */
  onDone: (intoId: string) => void;
}

/** Fold a duplicate actor, or a team's proposal, into another actor. */
export function MergeActorModal({ actor, onClose, onDone }: MergeActorModalProps): ReactElement {
  const qc = useQueryClient();
  const [into, setInto] = useState("");
  const [busy, setBusy] = useState(false);
  const merge = async () => {
    setBusy(true);
    try {
      const a = await mergeActor(actor.id, into);
      toast(`${actor.name} merged into ${a.name}`);
      void qc.invalidateQueries({ queryKey: ik.all });
      onDone(a.id);
      onClose();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={`Merge ${actor.name}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="danger" busy={busy} disabled={!into} onClick={merge}>
            Merge
          </Button>
        </>
      }
    >
      <p className="small">
        {actor.curation === "proposed"
          ? "Fold this team proposal into an actor already in the catalog."
          : "Fold this duplicate into another actor."}{" "}
        Its live TTP reports follow; its name and aliases become aliases of the survivor. Published versions keep the
        actor they were released with and resolve through the merge.
      </p>
      <Field label="Merge into">
        <ActorSelect value={into} onChange={setInto} exclude={actor.id} />
      </Field>
    </Modal>
  );
}
