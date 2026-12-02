import { useState, type ReactElement } from "react";
import { useLabels } from "@shared/auth";
import { toast, toastError } from "@shared/toast";
import type { RequirementAnswer } from "@shared/types";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Button } from "@shared/ui/Button";
import { Field } from "@shared/ui/Field";
import { Modal } from "@shared/ui/Modal";
import { Seg } from "@shared/ui/Seg";
import type { AnswerInput } from "./data";
import { CONFIDENCES, confidenceLabel } from "./words";

type Confidence = (typeof CONFIDENCES)[number];

/** A team a requirement is answered for. */
export interface AnswerTeam {
  id: string;
  name: string;
}

export interface AnswerDialogProps {
  requirement: { text: string; why: string };
  /** The teams it may be answered for besides the incident; the choice shows when there are two or more. */
  teams?: readonly AnswerTeam[];
  /** Answer for this team alone, with no choice (a team's plan). */
  team?: AnswerTeam;
  /** The current answer for a team, or for the incident (null), to start from. */
  current: (teamId: string | null) => RequirementAnswer | null;
  onSave: (a: AnswerInput) => Promise<unknown>;
  onClose: () => void;
}

/** Management or the Intel cell answers a requirement, for the incident or for one team, starting from the current
 * answer for that; the answer it replaces is kept. */
export function AnswerDialog({
  requirement: r,
  teams = [],
  team,
  current,
  onSave,
  onClose,
}: AnswerDialogProps): ReactElement {
  const draft = useAnswerDraft(current, team?.id ?? null);
  const [busy, setBusy] = useState(false);
  const save = async (): Promise<void> => {
    setBusy(true);
    try {
      await onSave({ text: draft.text.trim(), confidence: draft.confidence, workspace_id: draft.forId });
      toast("Answer saved");
      onClose();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  const was = current(draft.forId);
  return (
    <Modal
      title={titleFor(team, !!current(team?.id ?? null))}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={busy} disabled={!draft.text.trim()} onClick={save}>
            Save the answer
          </Button>
        </>
      }
    >
      <p className="req-asked">{r.text}</p>
      {r.why && <p className="small muted">{r.why}</p>}
      {!team && teams.length > 1 && <AnswerFor teams={teams} value={draft.forId} onChange={draft.choose} />}
      <Field
        label="Answer"
        hint={was ? "The answer it replaces stays in the requirement's history." : undefined}
        htmlFor="req-answer"
      >
        <AutoTextarea
          id="req-answer"
          minRows={3}
          value={draft.text}
          onChange={(e) => draft.setText(e.target.value)}
          placeholder="What we know, in a sentence or two"
        />
      </Field>
      <Field label="How sure are you?">
        <Seg<Confidence>
          value={draft.confidence}
          onChange={draft.setConfidence}
          options={CONFIDENCES.map((c) => ({ value: c, label: confidenceLabel(c) }))}
        />
      </Field>
    </Modal>
  );
}

/** For one team: "Answer for {team}", "Change the answer for {team}"; otherwise, as the button that opened it says,
 * by the incident's answer: "Answer the requirement", "Answer again". */
function titleFor(team: AnswerTeam | undefined, again: boolean): string {
  if (team) return `${again ? "Change the answer" : "Answer"} for ${team.name}`;
  return again ? "Answer again" : "Answer the requirement";
}

function confidenceOf(a: RequirementAnswer | null): Confidence {
  return CONFIDENCES.find((c) => c === a?.confidence) ?? "medium";
}

interface AnswerDraft {
  /** The team it answers for; null for the incident. */
  forId: string | null;
  text: string;
  confidence: Confidence;
  choose: (forId: string | null) => void;
  setText: (text: string) => void;
  setConfidence: (c: Confidence) => void;
}

/** The answer being written. Choosing whom it is for starts again from that one's current answer, unless the words
 * were already changed. */
function useAnswerDraft(
  current: (teamId: string | null) => RequirementAnswer | null,
  start: string | null,
): AnswerDraft {
  const [forId, setForId] = useState(start);
  const [text, setText] = useState(current(start)?.text ?? "");
  const [confidence, setConfidence] = useState(confidenceOf(current(start)));
  const choose = (next: string | null): void => {
    if (text === (current(forId)?.text ?? "")) {
      setText(current(next)?.text ?? "");
      setConfidence(confidenceOf(current(next)));
    }
    setForId(next);
  };
  return { forId, text, confidence, choose, setText, setConfidence };
}

/** Whom the answer is for: the incident, or one team. */
function AnswerFor({
  teams,
  value,
  onChange,
}: {
  teams: readonly AnswerTeam[];
  value: string | null;
  onChange: (forId: string | null) => void;
}): ReactElement {
  const team = (useLabels().workspace || "team").toLowerCase();
  return (
    <Field
      label="For"
      hint={`The answer for one ${team} shows only on its plan. The incident's answer shows on every plan.`}
      htmlFor="req-answer-for"
    >
      <select
        id="req-answer-for"
        className="select"
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value || null)}
      >
        <option value="">The incident</option>
        {teams.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
      </select>
    </Field>
  );
}
