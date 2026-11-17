// Ask the coach a question; it answers on the board.
import { useState, type ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@shared/api";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Button } from "@shared/ui/Button";
import { Modal } from "@shared/ui/Modal";
import { useSubmit } from "@shared/ui/useSubmit";
import { toast } from "@shared/toast";
import type { CoachStatus } from "@shared/types";
import { qk, useMyCoach } from "../../data";
import { allowanceText } from "../stream/CoachLine";

export interface CoachAskProps {
  invId: string;
  /** The coach mode set for the board, shown in the footer. */
  mode: string;
  onClose: () => void;
}

/** Why the question bank will answer though the person chose a model: their model allowance is used, as a coach card
 * answered from the question bank says it (CardView). The hour's is checked first, as the server does. */
const ALLOWANCE_USED_NOTES = {
  hour: "The model allowance for this hour is used, so the question bank will answer.",
  day: "The model allowance for today is used, so the question bank will answer.",
} as const;

/** The allowance the person has used up, if any: a limit of 0 is no limit. */
function allowanceUsed(a: CoachStatus["allowance"]): keyof typeof ALLOWANCE_USED_NOTES | null {
  if (a.per_hour > 0 && a.used_hour >= a.per_hour) return "hour";
  if (a.per_day > 0 && a.used_day >= a.per_day) return "day";
  return null;
}

/** Who will answer, or why the person can't ask yet. */
function askNote(status: CoachStatus, busy: boolean): string {
  if (busy) return "The coach is still answering your last question; you can ask again once it has answered.";
  if (!status.model_available || status.source === "bank") return "The question bank will answer.";
  const used = allowanceUsed(status.allowance);
  if (used) return ALLOWANCE_USED_NOTES[used];
  return `A model will answer. ${allowanceText(status.allowance)}.`;
}

/** Ask the coach a question (or, left empty, for the next evidence questions). Ask and Ctrl+Enter
 * send it once; not while the coach is still answering the person's last question. */
export function CoachAsk({ invId, mode, onClose }: CoachAskProps): ReactElement {
  const [msg, setMsg] = useState("");
  const qc = useQueryClient();
  const { status, busy: answering } = useMyCoach();
  const { submit: send, busy } = useSubmit(async () => {
    await api.post(`/investigations/${invId}/coach`, { message: msg || null });
    void qc.invalidateQueries({ queryKey: qk.coachStatus });
    toast("The coach will answer on the board");
    onClose();
  });
  return (
    <Modal
      title="@coach"
      onClose={onClose}
      footer={
        <>
          <span className="grow muted small">
            Mode: {mode}. The coach asks before it tells and stays inside this board.
          </span>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={busy} disabled={answering} onClick={send}>
            Ask
          </Button>
        </>
      }
    >
      <AutoTextarea
        minRows={3}
        value={msg}
        onChange={(e) => setMsg(e.target.value)}
        placeholder="What are you stuck on? (Leave empty for the next evidence questions.)"
        autoFocus
        onKeyDown={(e) => e.key === "Enter" && (e.ctrlKey || e.metaKey) && !answering && void send()}
      />
      {status && <p className="muted small coach-ask-note">{askNote(status, answering)}</p>}
    </Modal>
  );
}
