// The line at the foot of an investigation plan's grid that adds a technical question (SPEC 2.21): its words, a TTP, a
// source and a query, across the grid's columns. It is written without the mouse: Tab moves across, and Enter adds it.
import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactElement,
  type Ref,
} from "react";
import { AutoTextarea } from "../ui/AutoTextarea";
import { useSubmit } from "../ui/useSubmit";
import { sentTech, techProblem, wrongTtp, type SentTech } from "./techDraft";
import { useTechWork } from "./techWork";

interface Entry {
  text: string;
  ttps: string;
  source: string;
  what: string;
  lookingFor: string;
}

const OFF_PLAN = "The question is no longer on the plan.";
const EMPTY: Entry = { text: "", ttps: "", source: "", what: "", lookingFor: "" };
/** The query's box grows to this many lines, then scrolls. */
const MAX_ROWS = 8;

/** The technical question a line adds: with one source, and one query on it, when they are written. */
function sentEntry(e: Entry): SentTech {
  const step = { key: "step", id: null, what: e.what, looking_for: e.lookingFor };
  const source = { key: "source", id: null, name: e.source, gap: "", steps: [step] };
  return sentTech({ text: e.text, why: "", ttps: e.ttps, sources: [source] });
}

/** Why a line can't be added, and the box to put it right in. */
interface Problem {
  box: keyof Entry;
  says: string;
}

/** Why a line can't be added; null when it can. */
function entryProblem(sent: SentTech): Problem | null {
  if (sent.text !== "" && sent.sources[0]?.name === "") return { box: "source", says: "Name the source to look in." };
  const says = techProblem(sent);
  if (says === null) return null;
  if (sent.text === "") return { box: "text", says };
  return { box: wrongTtp(sent) === undefined ? "what" : "ttps", says };
}

export interface TechEntryHandle {
  /** Put the cursor in the line. */
  focus: () => void;
}

export interface TechEntryProps {
  /** Whether something is typed in the line. */
  onTyping: (typing: boolean) => void;
  ref: Ref<TechEntryHandle>;
}

export function TechEntry({ onTyping, ref }: TechEntryProps): ReactElement {
  const first = useRef<HTMLInputElement | null>(null);
  const { entry, set, problem, busy, onKeyDown } = useEntry(onTyping, first);
  useImperativeHandle(ref, () => ({ focus: () => first.current?.focus() }), []);
  const boxOf = (box: keyof Entry) => ({
    box,
    value: entry[box],
    wrong: problem?.box === box,
    onChange: (value: string) => set({ [box]: value }),
  });
  return (
    <div
      className="plan-tech-entry"
      onKeyDown={onKeyDown}
      aria-busy={busy}
      role="group"
      aria-label="Add a technical question"
    >
      <EntryField name="Technical question" placeholder="Add a technical question" {...boxOf("text")} ref={first} />
      <EntryField name="TTP" {...boxOf("ttps")} />
      <EntryField name="Source" {...boxOf("source")} />
      <AutoTextarea
        className="mono"
        minRows={1}
        maxRows={MAX_ROWS}
        value={entry.what}
        name="what"
        placeholder="Query or action"
        aria-label="Query or action"
        aria-invalid={problem?.box === "what"}
        spellCheck={false}
        onChange={(e) => set({ what: e.target.value })}
      />
      <EntryField name="Looking for" {...boxOf("lookingFor")} />
      <p className={problem ? "plan-tech-problem" : "plan-meta"} role="status">
        {problem?.says ?? "Tab moves across. Enter adds it, and Ctrl+Enter opens it for more."}
      </p>
    </div>
  );
}

interface EntryForm {
  entry: Entry;
  set: (part: Partial<Entry>) => void;
  /** Why it can't be added, once that was tried. */
  problem: Problem | null;
  busy: boolean;
  onKeyDown: (e: KeyboardEvent) => void;
}

/** What is typed in the line. Enter adds it (Shift+Enter starts a new line in the query), and the next one starts in
 * the `first` box; what was typed stays when it is refused. */
function useEntry(onTyping: (typing: boolean) => void, first: { current: HTMLInputElement | null }): EntryForm {
  const { changes, saves, start } = useTechWork();
  const [entry, setEntry] = useState<Entry>(EMPTY);
  const [problem, setProblem] = useState<Problem | null>(null);
  const typing = Object.values(entry).some((v: string) => v.trim() !== "");
  useEffect(() => onTyping(typing), [onTyping, typing]);
  const add = useSubmit(async (sent: SentTech, thenOpen: boolean) => {
    const added = await changes.add(sent);
    setEntry(EMPTY);
    if (thenOpen) start({ kind: "row", row: added });
    else first.current?.focus();
  });
  return {
    entry,
    set: (part) => {
      setEntry({ ...entry, ...part });
      setProblem(null);
    },
    problem,
    busy: add.busy,
    onKeyDown: (e) => {
      if (e.key !== "Enter" || e.shiftKey || e.repeat || e.nativeEvent.isComposing) return;
      e.preventDefault();
      const sent = sentEntry(entry);
      const wrong: Problem | null = saves ? entryProblem(sent) : { box: "text", says: OFF_PLAN };
      setProblem(wrong);
      if (wrong) e.currentTarget.querySelector<HTMLElement>(`[name="${wrong.box}"]`)?.focus();
      else void add.submit(sent, e.ctrlKey || e.metaKey);
    },
  };
}

interface EntryFieldProps {
  name: string;
  box: keyof Entry;
  /** What its box says while it is empty; its name, unless given. */
  placeholder?: string;
  value: string;
  /** What is in it can't be added. */
  wrong: boolean;
  onChange: (value: string) => void;
  ref?: Ref<HTMLInputElement>;
}

function EntryField({ name, box, placeholder = name, value, wrong, onChange, ref }: EntryFieldProps): ReactElement {
  return (
    <input
      ref={ref}
      className="input"
      name={box}
      value={value}
      placeholder={placeholder}
      aria-label={name}
      aria-invalid={wrong}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}
