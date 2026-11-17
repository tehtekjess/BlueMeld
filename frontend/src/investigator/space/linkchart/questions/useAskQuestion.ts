import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@shared/api";
import { toast, toastError } from "@shared/toast";
import type { QuestionPeople } from "@shared/types";
import type { QueryLike } from "@shared/ui/QueryState";
import type { ChartCtx } from "../chartCtx";
import type { AnchorOption } from "./filtering";
import { questionKeys } from "./questionKeys";

/** The people a question can be for change rarely: five minutes. */
const PEOPLE_STALE_MS = 300_000;

/** The "Ask a question" form's draft, the people it can go to, and asking. */
export interface AskQuestionDraft {
  text: string;
  setText: (v: string) => void;
  /** The anchor key the question is about; empty for the first choice. */
  about: string;
  setAbout: (v: string) => void;
  /** "team", "intel", or a person's id. */
  to: string;
  setTo: (v: string) => void;
  /** The requirement it is filed under; empty for none. */
  requirement: string;
  setRequirement: (v: string) => void;
  busy: boolean;
  people: QuestionPeople["people"];
  /** The people as loaded, for `QueryState`: its spinner, and its error with Try again. */
  peopleQuery: QueryLike<QuestionPeople>;
  ask: () => Promise<void>;
}

/** Whom the question is for, as the API takes it. */
function recipient(to: string): { for_kind: string; for_user_id: string | null } {
  const everyone = to === "team" || to === "intel";
  return { for_kind: everyone ? to : "user", for_user_id: everyone ? null : to };
}

/**
 * The draft of a new question. It lives with the questions tab, so closing the form keeps what was
 * typed. `asking` (an anchor key, or null when the form is closed) presets what it is about;
 * `onAsked` runs after a question is added.
 */
export function useAskQuestion(
  ctx: ChartCtx,
  { asking, anchors, onAsked }: { asking: string | null; anchors: readonly AnchorOption[]; onAsked: () => void },
): AskQuestionDraft {
  const people = useQuery({
    queryKey: questionKeys.people(ctx.wsId),
    queryFn: () => api.get<QuestionPeople>(`/workspaces/${ctx.wsId}/questions/people`),
    staleTime: PEOPLE_STALE_MS,
  });
  const [text, setText] = useState("");
  const [about, setAbout] = useState(asking ?? "");
  const [to, setTo] = useState("team");
  const [requirement, setRequirement] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (asking !== null) setAbout(asking);
  }, [asking]);

  const ask = async (): Promise<void> => {
    if (!text.trim()) {
      toast("Write the question first", { error: true });
      return;
    }
    const [kind, id] = (about || anchors[0]?.[0] || "").split(":");
    if (!kind) return;
    setBusy(true);
    const sent = text;
    try {
      await api.post(`/workspaces/${ctx.wsId}/questions`, {
        anchor_kind: kind,
        anchor_id: id,
        text: text.trim(),
        ...recipient(to),
        requirement_id: requirement || null,
      });
      toast("Question added");
      setText((now) => (now === sent ? "" : now)); // keep what was typed while it was sent
      onAsked();
      void ctx.refresh();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return {
    text,
    setText,
    about,
    setAbout,
    to,
    setTo,
    requirement,
    setRequirement,
    busy,
    people: people.data?.people ?? [],
    peopleQuery: people,
    ask,
  };
}
