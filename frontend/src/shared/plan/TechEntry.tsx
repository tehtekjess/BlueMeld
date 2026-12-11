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
import { sentTech, techProblem, type SentTech } from "./techDraft";
import { useTechWork } from "./techWork";

interface Entry {
  text: string;
  ttps: string;
  source: string;
  what: string;
  lookingFor: string;
}

const EMPTY: Entry = { text: "", ttps: "", source: "", what: "", lookingFor: "" };
/** The query's box grows to this many lines, then scrolls. */
const MAX_ROWS = 8;

/** The technical question a line adds: with one source, and one query on it, when they are written. */
function sentEntry(e: Entry): SentTech {
  const step = { key: "step", id: null, what: e.what, looking_for: e.lookingFor };
  const source = { key: "source", id: null, name: e.source, gap: "", steps: [step] };
  return sentTech({ text: e.text, why: "", ttps: e.ttps, sources: [source] });
}

/** Why a line can't be added; null when it can. */
function entryProblem(sent: SentTech): string | null {
  const [source] = sent.sources;
  if (sent.text !== "" && source?.name === "") return "Name the source to look in.";
  return techProblem(sent);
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
  return (
    <div
      className="plan-tech-entry"
      onKeyDown={onKeyDown}
      aria-busy={busy}
      role="group"
      aria-label="Add a technical question"
    >
      <EntryField
        name="Technical question"
        placeholder="Add a technical question"
        value={entry.text}
        onChange={(text) => set({ text })}
        ref={first}
      />
      <EntryField name="TTP" value={entry.ttps} onChange={(ttps) => set({ ttps })} />
      <EntryField name="Source" value={entry.source} onChange={(source) => set({ source })} />
      <AutoTextarea
        className="mono"
        minRows={1}
        maxRows={MAX_ROWS}
        value={entry.what}
        placeholder="Query or action"
        aria-label="Query or action"
        spellCheck={false}
        onChange={(e) => set({ what: e.target.value })}
      />
      <EntryField name="Looking for" value={entry.lookingFor} onChange={(lookingFor) => set({ lookingFor })} />
      <p className={problem ? "plan-tech-problem" : "plan-meta"} role="status">
        {problem ?? "Tab moves across. Enter adds it, and Ctrl+Enter opens it for more."}
      </p>
    </div>
  );
}

interface EntryForm {
  entry: Entry;
  set: (part: Partial<Entry>) => void;
  /** Why it can't be added, once that was tried. */
  problem: string | null;
  busy: boolean;
  onKeyDown: (e: KeyboardEvent) => void;
}

/** What is typed in the line. Enter adds it (Shift+Enter starts a new line in the query), and the next one starts in
 * the `first` box; what was typed stays when it is refused. */
function useEntry(onTyping: (typing: boolean) => void, first: { current: HTMLInputElement | null }): EntryForm {
  const { changes, saves, start } = useTechWork();
  const [entry, setEntry] = useState<Entry>(EMPTY);
  const [problem, setProblem] = useState<string | null>(null);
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
      const wrong = saves ? entryProblem(sent) : "The question is no longer on the plan.";
      setProblem(wrong);
      if (wrong === null) void add.submit(sent, e.ctrlKey || e.metaKey);
    },
  };
}

interface EntryFieldProps {
  name: string;
  /** What its box says while it is empty; its name, unless given. */
  placeholder?: string;
  value: string;
  onChange: (value: string) => void;
  ref?: Ref<HTMLInputElement>;
}

function EntryField({ name, placeholder = name, value, onChange, ref }: EntryFieldProps): ReactElement {
  return (
    <input
      ref={ref}
      className="input"
      value={value}
      placeholder={placeholder}
      aria-label={name}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}
