// What is open for writing on an investigation plan (SPEC 2.21): one thing at a time, and what is typed in it isn't lost
// without asking.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactElement,
} from "react";
import type { TechQuestion } from "../types";
import { useLeaveGuard } from "../ui/useLeaveGuard";
import type { TechChanges } from "./techData";
import { stepsOf } from "./techState";

/** What is open: a technical question whole, its answer, or the result of one of its queries. */
export interface OpenPart {
  kind: "row" | "answer" | "result";
  /** The technical question as it was when it opened: what shows should someone remove it meanwhile. */
  row: TechQuestion;
  /** For a result, the id of its query. */
  stepId?: string;
  /** Open it with a source to write. */
  addSource?: boolean;
}

/** The technical questions that show, the open one among them: as it was when it opened, once someone has removed it,
 * or the query whose result is being written. */
export function shownRows(rows: readonly TechQuestion[], open: OpenPart | null): readonly TechQuestion[] {
  if (!open) return rows;
  const now = rows.find((t) => t.id === open.row.id);
  if (!now) return [...rows, open.row];
  if (open.kind !== "result" || stepsOf(now).some((k) => k.id === open.stepId)) return rows;
  return rows.map((t) => (t === now ? open.row : t));
}

/** What a part of the grid needs to open itself for writing. */
export interface TechWork {
  /** The reader adds, changes and answers technical questions. */
  works: boolean;
  /** The question is still on the plan, so what is written can be saved. */
  saves: boolean;
  changes: TechChanges;
  open: OpenPart | null;
  /** Open a part, in place of the one that is open: what was typed there asks first, and what is being saved there is
   * saved first. */
  start: (part: OpenPart) => void;
  /** Put the open part away: the same. */
  cancel: () => void;
  /** Put it away once it is saved. */
  done: () => void;
  /** Whether what is typed in the open part differs from what is stored. */
  setUnsaved: (unsaved: boolean) => void;
  /** Whether it is being saved. */
  setSaving: (saving: boolean) => void;
}

const TechWorkContext = createContext<TechWork | null>(null);
export const TechWorkProvider = TechWorkContext.Provider;

/** The grid that a part of it is in. */
export function useTechWork(): TechWork {
  const work = useContext(TechWorkContext);
  if (!work) throw new Error("A part of an investigation plan is drawn outside its grid.");
  return work;
}

/** What is open in a grid, and the question that asks before what was typed is lost: also when `typing`, as there is
 * something typed elsewhere in the grid, and the person leaves the page. */
export function useOpenPart(typing: boolean): Omit<TechWork, "works" | "saves" | "changes"> & {
  asking: ReactElement | null;
} {
  const [open, setOpen] = useState<OpenPart | null>(null);
  const [unsaved, setUnsaved] = useState(false);
  const { leave, asking } = useLeaveGuard(unsaved || typing);
  const saving = useRef(false);
  // what was asked for while the open part was being saved: it waits for that, and is dropped if it is refused
  const next = useRef<OpenPart | null>(null);
  const put = (part: OpenPart | null): void => {
    saving.current = false;
    next.current = null;
    setUnsaved(false);
    setOpen(part);
  };
  const askThenPut = (part: OpenPart | null): void => {
    if (saving.current) next.current = part;
    else if (unsaved) leave(() => put(part));
    else put(part);
  };
  const setSaving = useCallback((now: boolean): void => {
    saving.current = now;
    if (!now) next.current = null;
  }, []);
  return {
    open,
    start: askThenPut,
    cancel: () => askThenPut(null),
    done: () => put(next.current),
    setUnsaved,
    setSaving,
    asking,
  };
}

/** Tells the grid how the form that is open in it stands: whether something is typed in it, and whether that is being
 * saved. */
export function useFormStands(unsaved: boolean, saving: boolean): void {
  const { setUnsaved, setSaving } = useTechWork();
  useEffect(() => setUnsaved(unsaved), [setUnsaved, unsaved]);
  useEffect(() => setSaving(saving), [setSaving, saving]);
}

/** The keys of a form that is open in place: Ctrl+Enter saves it, and Escape puts it away. Those pressed in a dialog
 * over the page aren't its own. */
export function formKeys(save: () => void, cancel: () => void): (e: KeyboardEvent<HTMLElement>) => void {
  return (e) => {
    if (!(e.target instanceof Node) || !e.currentTarget.contains(e.target) || e.nativeEvent.isComposing) return;
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) save();
    else if (e.key === "Escape") cancel();
    else return;
    e.preventDefault();
  };
}
