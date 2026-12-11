// The form that adds a hypothesis, or changes one: what it holds, whether it can be sent, and sending it (SPEC 2.21).
// Someone who decides changes the plan at once; anyone else's goes for approval.
import { useState } from "react";
import { useMe } from "../auth";
import { usePlanRequirements } from "../requirements/data";
import { toast } from "../toast";
import type { PlanHypothesis, PlanHypothesisChange, PlanList, PlanRequirements } from "../types";
import type { QueryLike } from "../ui/QueryState";
import { useSubmit } from "../ui/useSubmit";
import { changedFields, draftOf, type HypothesisDraft, type HypothesisPatch } from "./hypotheses";
import { useHypothesisChanges, type HypothesisChanges, type PlanSource } from "./listData";
import { modeOf, ownChange, sendsNothing, stillWaits, type FormFoot, type FormMode } from "./suggestForm";

/** What the toast says once it is sent. */
const DONE: Readonly<Record<FormMode, string>> = {
  add: "Hypothesis added",
  suggest: "Hypothesis sent for approval",
  edit: "Hypothesis saved",
  change: "Change sent for approval",
  rewrite: "Hypothesis sent for approval",
};

export interface HypothesisFormOptions {
  source: PlanSource;
  list: PlanList;
  /** The tactic a new one starts under; none to choose one. */
  tactic?: string;
  /** The requirement a new one starts out supporting; none to choose. */
  requirement?: string;
  /** The hypothesis to change; none to add one. */
  editing?: PlanHypothesis;
  onClose: () => void;
}

export interface HypothesisForm extends FormFoot {
  /** The hypothesis being changed as the plan has it now, or as it last was; none for a new one. */
  now: PlanHypothesis | undefined;
  draft: HypothesisDraft;
  /** Change some of what it holds. */
  set: (d: HypothesisPatch) => void;
  requirements: QueryLike<PlanRequirements>;
  changes: HypothesisChanges;
  /** It has what it needs, and something to send. */
  ready: boolean;
  busy: boolean;
  submit: () => Promise<void>;
}

/** Only the requirements still on the list: one closed since the form opened isn't shown, so it couldn't be unticked. */
function onTheList(d: HypothesisDraft, requirements: PlanRequirements | undefined): HypothesisDraft {
  if (!requirements) return d;
  const listed = new Set(requirements.requirements.map((r) => r.id));
  return { ...d, requirement_ids: d.requirement_ids.filter((id) => listed.has(id)) };
}

/** The form's state: what is written, compared with what it opened on and with what the plan says. */
export function useHypothesisForm(options: HypothesisFormOptions): HypothesisForm {
  const { source, list, tactic, requirement, editing, onClose } = options;
  const now = list.hypotheses.find((h) => h.id === editing?.id) ?? editing;
  const mode = modeOf(now, list.decides);
  const own = useOwnChange(editing);
  const changes = useHypothesisChanges(source.planKey, source.team.id);
  const requirements = usePlanRequirements(source.listKey, source.team.id);
  const [start] = useState<HypothesisDraft>(() =>
    editing
      ? draftOf(editing, own)
      : {
          tactic: tactic ?? "",
          text: "",
          why: "",
          requirement_ids: requirement ? [requirement] : [],
          verdict: "testing",
        },
  );
  const [draft, setDraft] = useState(start);
  const listed = (d: HypothesisDraft): HypothesisDraft => onTheList(d, requirements.data);
  const edited = !sendsNothing(changedFields(listed(start), listed(draft)));
  // what is sent of an edit: what differs from the hypothesis itself, the reader's waiting change included
  const patch = editing ? changedFields(listed(draftOf(editing, null)), listed(draft)) : {};
  const unchanged = editing !== undefined && edited && sendsNothing(patch);
  const ready = draft.text.trim() !== "" && draft.tactic !== "" && edited && !unchanged;
  const { submit, busy } = useSubmit(
    async () => {
      if (editing) await changes.edit(editing.id, patch);
      else await changes.add(newHypothesis(listed(draft)));
      toast(DONE[mode]);
      onClose();
    },
    { ready },
  );
  return {
    mode,
    now,
    draft,
    set: (d) => setDraft((was) => ({ ...was, ...d })),
    requirements,
    changes,
    replaces: stillWaits(own, now),
    unchanged,
    ready,
    busy,
    submit,
  };
}

/** The reader's own change to the hypothesis, waiting for approval as the form opens. */
function useOwnChange(editing: PlanHypothesis | undefined): PlanHypothesisChange | null {
  const me = useMe().user.id;
  const [own] = useState(() => (editing ? ownChange(editing, me) : null));
  return own;
}

/** A new hypothesis as it is sent: it starts untested, so it has no verdict to send. */
function newHypothesis(d: HypothesisDraft): Omit<HypothesisDraft, "verdict"> {
  return { tactic: d.tactic, text: d.text.trim(), why: d.why.trim(), requirement_ids: d.requirement_ids };
}
