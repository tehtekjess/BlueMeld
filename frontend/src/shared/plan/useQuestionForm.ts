// The form that adds a question, or changes one: what it holds, whether it can be sent, and sending it (SPEC 2.21).
// Someone who decides changes the plan at once; anyone else's goes for approval.
import { useState } from "react";
import { useMe } from "../auth";
import { usePlanRequirements } from "../requirements/data";
import { toast } from "../toast";
import type { PlanKnown, PlanLevel, PlanList, PlanQuestion, PlanQuestionChange, PlanRequirements } from "../types";
import type { ChecklistItem } from "../ui/FilterChecklist";
import type { QueryLike } from "../ui/QueryState";
import { useSubmit } from "../ui/useSubmit";
import { tacticGroups } from "./hypotheses";
import type { PlanSource } from "./listData";
import { useQuestionChanges } from "./questionData";
import { changedQuestion, questionDraft, sentUnder, type QuestionDraft, type Under } from "./questions";
import { modeOf, ownChange, sendsNothing, stillWaits, type FormFoot, type FormMode } from "./suggestForm";

/** What the toast says once it is sent. */
const DONE: Readonly<Record<FormMode, string>> = {
  add: "Question added",
  suggest: "Question sent for approval",
  edit: "Question saved",
  change: "Change sent for approval",
  rewrite: "Question sent for approval",
};

/** The priority a new question starts at. */
const START_LEVEL: PlanLevel = "medium";

export interface QuestionFormOptions {
  source: PlanSource;
  list: PlanList;
  /** What a new one starts under; none to choose it. */
  under?: Under;
  /** The question to change; none to add one. */
  editing?: PlanQuestion;
  /** The assumption a new one is made from, which it tests; it starts from its words. */
  tests?: PlanKnown;
  onClose: () => void;
}

export interface QuestionForm extends FormFoot {
  draft: QuestionDraft;
  /** Change some of what it holds. */
  set: (d: Partial<QuestionDraft>) => void;
  /** Choose what it sits under, by its id. */
  choose: (id: string) => void;
  /** What it can sit under: the plan's hypotheses under their tactics, then the requirements. */
  places: readonly ChecklistItem[];
  requirements: QueryLike<PlanRequirements>;
  /** It has what it needs, and something to send. */
  ready: boolean;
  busy: boolean;
  submit: () => Promise<void>;
}

/** The form's state: what is written, compared with what it opened on and with what the plan says. */
export function useQuestionForm({ source, list, under, editing, tests, onClose }: QuestionFormOptions): QuestionForm {
  const now = list.questions.find((q) => q.id === editing?.id) ?? editing;
  const mode = modeOf(now, list.decides);
  const own = useOwnChange(editing);
  const changes = useQuestionChanges(source.planKey, source.team.id);
  const requirements = usePlanRequirements(source.listKey, source.team.id);
  const [start] = useState<QuestionDraft>(() =>
    editing ? questionDraft(editing, own) : { text: tests?.text ?? "", under: under ?? null, level: START_LEVEL },
  );
  const [draft, setDraft] = useState(start);
  const places = placesFor(list, requirements.data, now);
  const placed = places.some((p) => p.id === draft.under?.id);
  // what is sent of an edit: what differs from the question itself, the reader's waiting change included
  const patch = editing ? changedQuestion(questionDraft(editing, null), draft) : {};
  const edited = !sendsNothing(changedQuestion(start, draft));
  const unchanged = editing !== undefined && edited && sendsNothing(patch);
  const ready = draft.text.trim() !== "" && placed && (editing === undefined || (edited && !unchanged));
  const { submit, busy } = useSubmit(
    async () => {
      if (editing) await changes.edit(editing.id, patch);
      else if (draft.under)
        await changes.add({
          text: draft.text.trim(),
          level: draft.level,
          ...sentUnder(draft.under),
          ...(tests && { known_id: tests.id }),
        });
      toast(DONE[mode]);
      onClose();
    },
    { ready },
  );
  const set = (d: Partial<QuestionDraft>): void => setDraft((was) => ({ ...was, ...d }));
  return {
    mode,
    draft,
    set,
    choose: (id) =>
      set({ under: { kind: list.hypotheses.some((h) => h.id === id) ? "hypothesis" : "requirement", id } }),
    places,
    requirements,
    replaces: stillWaits(own, now),
    unchanged,
    ready,
    busy,
    submit,
  };
}

/** The reader's own change to the question, waiting for approval as the form opens. */
function useOwnChange(editing: PlanQuestion | undefined): PlanQuestionChange | null {
  const me = useMe().user.id;
  const [own] = useState(() => (editing ? ownChange(editing, me) : null));
  return own;
}

const UNDER_A_REQUIREMENT = "Straight under a requirement";

/** What a question can sit under: the hypotheses on the plan under their tactics, in the matrix's order, then the
 * requirements on the list. The closed one that this question sits under already is there too. */
function placesFor(list: PlanList, d: PlanRequirements | undefined, q: PlanQuestion | undefined): ChecklistItem[] {
  const hypotheses = tacticGroups(list).flatMap((g) =>
    g.hypotheses.filter((h) => h.state === "current").map((h) => ({ id: h.id, label: h.text, group: g.name })),
  );
  const listed = (d?.requirements ?? []).map((r, i) => ({
    id: r.id,
    label: `${i + 1}. ${r.text}`,
    group: UNDER_A_REQUIREMENT,
  }));
  const here = q?.requirement;
  if (!here || listed.some((r) => r.id === here.id)) return [...hypotheses, ...listed];
  const hint = here.on_list ? undefined : "Closed";
  return [...hypotheses, ...listed, { id: here.id, label: here.text, group: UNDER_A_REQUIREMENT, hint }];
}
