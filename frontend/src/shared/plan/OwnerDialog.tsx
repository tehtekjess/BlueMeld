import { useState, type ReactElement } from "react";
import { toast } from "../toast";
import type { PlanOwner, PlanPerson } from "../types";
import { Button } from "../ui/Button";
import { Field } from "../ui/Field";
import { Modal } from "../ui/Modal";
import { QueryView } from "../ui/QueryView";
import { useSubmit } from "../ui/useSubmit";
import type { QuestionDialogProps } from "./AnswerQuestionDialog";
import { usePlanPeople, useQuestionChanges } from "./questionData";

/** Choosing who owns a question, or nobody. */
export function OwnerDialog({ q, source, onClose }: QuestionDialogProps): ReactElement {
  const { planKey, team } = source;
  const people = usePlanPeople(planKey, team.id);
  const changes = useQuestionChanges(planKey, team.id);
  const was = q.owner?.id ?? null;
  const [picked, setPicked] = useState<string | null>(); // undefined until one is picked: the owner may change meanwhile
  const chosen = picked === undefined ? was : picked;
  const ready = chosen !== was;
  const save = useSubmit(
    async () => {
      await changes.setOwner(q.id, chosen);
      toast(chosen === null ? "Nobody owns the question now" : "Owner changed");
      onClose();
    },
    { ready },
  );
  return (
    <Modal
      title="Change the owner"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={save.busy} disabled={!ready} onClick={() => void save.submit()}>
            Save
          </Button>
        </>
      }
    >
      <p className="plan-details-text">{q.text}</p>
      <QueryView query={people} errorTitle="Could not load who can own it">
        {(list) => <OwnerField people={list} owner={q.owner} chosen={chosen} onChoose={setPicked} />}
      </QueryView>
    </Modal>
  );
}

interface OwnerFieldProps {
  people: readonly PlanOwner[];
  /** Who owns it now. */
  owner: PlanPerson | null;
  chosen: string | null;
  onChoose: (id: string | null) => void;
}

/** Nobody, then everyone who can own it; and its owner, when they no longer can. */
function OwnerField({ people, owner, chosen, onChoose }: OwnerFieldProps): ReactElement {
  const left = owner?.id && !people.some((p) => p.id === owner.id) ? owner : null;
  return (
    <Field label="Owner">
      <select className="select" value={chosen ?? ""} onChange={(e) => onChoose(e.target.value || null)}>
        <option value="">Nobody</option>
        {people.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
        {left && <option value={left.id ?? ""}>{left.name ?? "Someone"} (has left)</option>}
      </select>
    </Field>
  );
}
