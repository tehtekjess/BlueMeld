// What the forms of what a plan lists share (a hypothesis, a question): what sending one does. Someone who decides
// changes the plan at once; anyone else's goes for approval (SPEC 2.21).
import type { PlanItemState, PlanPerson } from "../types";

/** What a form does: add one or suggest one; edit one on the plan or suggest a change to it; or write one's own
 * suggestion again. */
export type FormMode = "add" | "suggest" | "edit" | "change" | "rewrite";

/** What the form of `editing` does, or of a new one. */
export function modeOf(editing: { state: PlanItemState } | undefined, decides: boolean): FormMode {
  if (!editing) return decides ? "add" : "suggest";
  if (editing.state === "suggested") return "rewrite";
  return decides ? "edit" : "change";
}

/** What waits on a row of the plan, as far as who may write it again goes. */
interface Writable {
  state: PlanItemState;
  by: PlanPerson;
  change: { by: PlanPerson } | null;
}

/** Whether the reader may write it again: one on the plan, for someone who decides; a change to it, unless someone
 * else's waits (one waits at a time, and it shows under it); or a suggestion of their own. */
export function mayWriteAgain(item: Writable, reader: { id: string; decides: boolean }): boolean {
  if (item.state === "suggested") return !reader.decides && item.by.id === reader.id;
  return reader.decides || item.change === null || item.change.by.id === reader.id;
}

/** The reader's own change that waits for approval on it, if one does: an editor opens on it. */
export function ownChange<C extends { by: PlanPerson }>(item: { change: C | null }, userId: string): C | null {
  return item.change?.by.id === userId ? item.change : null;
}

/** Whether the reader's own change, which waited as a form opened, waits still. */
export function stillWaits(own: { id: string } | null, now: { change: { id: string } | null } | undefined): boolean {
  return own !== null && now?.change?.id === own.id;
}

/** Whether an edit sends nothing. */
export function sendsNothing(patch: object): boolean {
  return Object.keys(patch).length === 0;
}

/** What a form says at its foot of where what it sends goes. */
export interface FormFoot {
  mode: FormMode;
  /** It replaces the reader's own change that waits for approval. */
  replaces: boolean;
  /** It would change nothing: it says what the plan already says. */
  unchanged: boolean;
}

/** What sending it does, for someone whose changes are approved by others; and why it can't be sent when it only says
 * again what the plan says. `decider` names who approves it. */
export function footNote({ mode, replaces, unchanged }: FormFoot, decider: string): string {
  if (unchanged && replaces) return "The plan says this already. Withdraw your change to take it back.";
  if (mode === "add" || mode === "edit") return "";
  if (replaces) return `It replaces your change that is waiting. ${decider} approves it.`;
  if (mode === "rewrite") return `It replaces your suggestion. ${decider} approves it.`;
  return `${decider} approves it before it ${mode === "suggest" ? "joins" : "changes"} the plan.`;
}
