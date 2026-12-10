// The form that adds a hypothesis, or changes one: what it holds, whether it can be sent, and sending it (SPEC 2.21).
// Someone who decides changes the plan at once; anyone else's goes for approval.
import { useState } from "react";
import { useMe } from "../auth";
import { usePlanRequirements } from "../requirements/data";
import { toast } from "../toast";
import type { PlanHypothesis, PlanList, PlanRequirements } from "../types";
import type { QueryLike } from "../ui/QueryState";
import { useSubmit } from "../ui/useSubmit";
import { changedFields, draftOf, ownChange, type HypothesisDraft, type HypothesisPatch } from "./hypotheses";
import { useHypothesisChanges, type HypothesisChanges, type PlanSource } from "./listData";

/** What the dialog does: add one or suggest one; edit one on the plan or suggest a change to it; or write one's own
 * suggestion again. */
export type HypothesisMode = "add" | "suggest" | "edit" | "change" | "rewrite";

function modeOf(editing: PlanHypothesis | undefined, decides: boolean): HypothesisMode {
  if (!editing) return decides ? "add" : "suggest";
  if (editing.state === "suggested") return "rewrite";
  return decides ? "edit" : "change";
}

/** What the toast says once it is sent. */
const DONE: Readonly<Record<HypothesisMode, string>> = {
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
  /** The hypothesis to change; none to add one. */
  editing?: PlanHypothesis;
  onClose: () => void;
}

export interface HypothesisForm {
  mode: HypothesisMode;
  /** The hypothesis being changed as the plan has it now, or as it last was; none for a new one. */
  now: PlanHypothesis | undefined;
  draft: HypothesisDraft;
  /** Change some of what it holds. */
  set: (d: HypothesisPatch) => void;
  requirements: QueryLike<PlanRequirements>;
  changes: HypothesisChanges;
  /** It replaces the reader's own change that waits for approval. */
  replaces: boolean;
  /** It would change nothing: it says what the plan already says. */
  unchanged: boolean;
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

function isEmpty(patch: HypothesisPatch): boolean {
  return Object.keys(patch).length === 0;
}

/** The form's state: what is written, compared with what it opened on and with what the plan says. */
export function useHypothesisForm({ source, list, tactic, editing, onClose }: HypothesisFormOptions): HypothesisForm {
  const now = list.hypotheses.find((h) => h.id === editing?.id) ?? editing;
  const mode = modeOf(now, list.decides);
  const own = useOwnChange(editing);
  const changes = useHypothesisChanges(source.planKey, source.team.id);
  const requirements = usePlanRequirements(source.listKey, source.team.id);
  const [start] = useState<HypothesisDraft>(() =>
    editing
      ? draftOf(editing, own)
      : { tactic: tactic ?? "", text: "", why: "", requirement_ids: [], verdict: "testing" },
  );
  const [draft, setDraft] = useState(start);
  const listed = (d: HypothesisDraft): HypothesisDraft => onTheList(d, requirements.data);
  const edited = !isEmpty(changedFields(listed(start), listed(draft)));
  // what is sent of an edit: what differs from the hypothesis itself, the reader's waiting change included
  const patch = editing ? changedFields(listed(draftOf(editing, null)), listed(draft)) : {};
  const unchanged = editing !== undefined && edited && isEmpty(patch);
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

/** Whether the reader's own change, which waited as the form opened, waits still. */
function stillWaits(own: ReturnType<typeof ownChange>, now: PlanHypothesis | undefined): boolean {
  return own !== null && now?.change?.id === own.id;
}

/** The reader's own change to the hypothesis, waiting for approval as the form opens. */
function useOwnChange(editing: PlanHypothesis | undefined): ReturnType<typeof ownChange> {
  const me = useMe().user.id;
  const [own] = useState(() => (editing ? ownChange(editing, me) : null));
  return own;
}

/** A new hypothesis as it is sent: it starts untested, so it has no verdict to send. */
function newHypothesis(d: HypothesisDraft): Omit<HypothesisDraft, "verdict"> {
  return { tactic: d.tactic, text: d.text.trim(), why: d.why.trim(), requirement_ids: d.requirement_ids };
}
