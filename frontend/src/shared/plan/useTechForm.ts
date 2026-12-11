// A technical question open for editing (SPEC 2.21): what is typed, saving it over the version that was read, and what
// happens when somebody else saves or removes it first.
import { useEffect, useReducer, useRef, useState, type Dispatch } from "react";
import { ApiError, HTTP_STATUS } from "../api";
import { toast, toastError } from "../toast";
import type { TechQuestion } from "../types";
import { useSubmit } from "../ui/useSubmit";
import { asNew, draftOf, edited, sameTech, sentTech, techProblem, type TechDraft, type TechEdit } from "./techDraft";
import { broughtIn, changedMeanwhile, type TechChange } from "./techMeanwhile";
import { useTechWork, type OpenPart } from "./techWork";

/** What somebody else did with the technical question since it was opened. `seen` once their changes are brought in. */
export type Meanwhile =
  { kind: "removed" } | { kind: "changed" } | { kind: "seen"; changes: readonly TechChange[] } | null;

export interface TechForm {
  draft: TechDraft;
  edit: Dispatch<TechEdit>;
  meanwhile: Meanwhile;
  /** Bring in what somebody else saved, keeping what was typed. */
  bringIn: () => void;
  /** Why it can't be saved, once something is typed; null when it can. */
  problem: string | null;
  ready: boolean;
  busy: boolean;
  save: () => Promise<void>;
  /** Remove it, for the whole team. */
  remove: () => Promise<void>;
}

function opening({ row, addSource }: OpenPart): TechDraft {
  const draft = draftOf(row);
  return addSource ? edited(draft, { do: "add source" }) : draft;
}

/** Whether a save was refused because somebody saved it first. */
function isConflict(e: unknown): boolean {
  return e instanceof ApiError && e.status === HTTP_STATUS.conflict;
}

/** The form of the technical question that `open` holds. `now` is what is stored; undefined once it is removed. */
export function useTechForm(open: OpenPart, now: TechQuestion | undefined): TechForm {
  const { changes, saves, done, setUnsaved } = useTechWork();
  const [base, setBase] = useState(open.row); // what the edit is measured against, and its version sent back
  const [draft, edit] = useReducer(edited, open, opening);
  const [seen, setSeen] = useState<readonly TechChange[] | null>(null);
  // a save that is refused brings in what somebody else did to what is typed by then
  const typed = useRef(draft);
  typed.current = draft;
  const sent = sentTech(draft);
  const removed = now === undefined;
  const unsaved = !sameTech(sent, sentTech(draftOf(base)));
  useEffect(() => setUnsaved(unsaved), [setUnsaved, unsaved]);
  const problem = techProblem(sent);
  const ready = saves && problem === null && (unsaved || removed);
  const bringIn = (stored: TechQuestion): void => {
    setSeen(changedMeanwhile(base, stored, typed.current));
    edit({ do: "take", draft: broughtIn(base, stored, typed.current) });
    setBase(stored);
  };
  const { submit, busy } = useSubmit(
    async () => {
      if (removed) await changes.add(asNew(sent));
      else await changes.save(base.id, { ...sent, version: base.version });
      done();
    },
    {
      ready,
      onError: (e) => {
        const stored = changes.latest(base.id);
        if (isConflict(e) && stored && stored.version !== base.version) bringIn(stored);
        else toastError(e);
      },
    },
  );
  return {
    draft,
    edit,
    meanwhile: busy ? null : whatHappened({ now, base, seen }),
    bringIn: () => now && bringIn(now),
    problem: unsaved ? problem : null,
    ready,
    busy,
    save: submit,
    remove: async () => {
      await changes.remove(base.id);
      toast("Technical question removed");
      done();
    },
  };
}

interface Since {
  now: TechQuestion | undefined;
  base: TechQuestion;
  seen: readonly TechChange[] | null;
}

function whatHappened({ now, base, seen }: Since): Meanwhile {
  if (!now) return { kind: "removed" };
  if (now.version !== base.version) return { kind: "changed" };
  return seen && { kind: "seen", changes: seen };
}
