import { useState } from "react";
import { api } from "../api";
import { toast } from "../toast";
import type { Question } from "../types";
import { useExclusiveSubmit } from "../ui/useSubmit";

/** What one of a question's buttons does: answer, mark it can't be answered, reopen or remove it. */
export type QuestionAction = "answered" | "cant" | "reopen" | "remove";

/**
 * Called with the updated question, or null when it was removed. It may return a promise (the list
 * reloading): the action's button stays busy until it settles, so a second click can't repeat the action.
 */
export type QuestionChanged = (q: Question | null) => unknown;

/** A question's answer draft and the actions on it. */
export interface QuestionActions {
  answering: boolean;
  setAnswering: (on: boolean) => void;
  text: string;
  setText: (v: string) => void;
  /** Evidence ids picked to attach to the answer. */
  picked: string[];
  setPicked: (ids: string[]) => void;
  /** The action in flight, if any: its button shows busy, and every action button waits for it. */
  running: QuestionAction | null;
  /** Answers the question, or marks it as one that can't be answered (the text says why). */
  send: (status: "answered" | "cant") => Promise<void>;
  reopen: () => Promise<void>;
  remove: () => Promise<void>;
}

/**
 * Answering, reopening and removing one question, one action at a time. `onChanged` gets the updated
 * question, or null when it was removed. Failures show as toasts.
 */
export function useQuestionActions(q: Question, onChanged: QuestionChanged): QuestionActions {
  const [answering, setAnswering] = useState(false);
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const { running, run } = useExclusiveSubmit<QuestionAction>();

  const send = (status: "answered" | "cant"): Promise<void> =>
    run(status, async () => {
      if (!text.trim()) {
        toast(status === "answered" ? "Write the answer first" : "Say why it can't be answered", { error: true });
        return;
      }
      const out = await api.post<Question>(`/questions/${q.id}/answer`, {
        status,
        answer: text.trim(),
        evidence_ids: picked,
      });
      toast(status === "answered" ? "Answered" : "Marked as can't answer");
      setAnswering(false);
      setText("");
      setPicked([]);
      await onChanged(out);
    });
  const reopen = (): Promise<void> =>
    run("reopen", async () => {
      await onChanged(await api.post<Question>(`/questions/${q.id}/reopen`));
    });
  const remove = (): Promise<void> =>
    run("remove", async () => {
      await api.del(`/questions/${q.id}`);
      toast("Question removed");
      await onChanged(null);
    });
  return { answering, setAnswering, text, setText, picked, setPicked, running, send, reopen, remove };
}
